const express = require('express')
const mongoose = require('mongoose')
const router = express.Router()
const rateLimit = require('express-rate-limit')

const Message = require('../models/Message')
const User = require('../models/User')
const Report = require('../models/Report')
const Block = require('../models/Block')
const DeviceKey = require('../models/DeviceKey')
const DeviceKeySet = require('../models/DeviceKeySet')
const { incrementDeviceKeySetRevision, acquireDeviceKeySetFence } = require('../utils/deviceKeySetRevision')
const { validateV2MessageInput } = require('../utils/messageEnvelopeV2')
const { protect, hasRole } = require('../middleware/auth')
const { sendPushNotification } = require('../utils/sendPush')
const { normalizeLegacyPublicKey } = require('../utils/legacyPublicKey')
const { validateDeviceKeyInput } = require('../utils/deviceKeyInput')
const { recordAudit } = require('../utils/audit')

const deviceKeyRegistrationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many device-key registration attempts. Try again later.' }
})

const messageLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  message: { success: false, error: 'Sending too fast. Slow down.' }
})

const MAX_CIPHERTEXT_LENGTH = 10000
const MAX_NONCE_LENGTH = 1000
const MAX_DISCLOSED_CONTENT_LENGTH = 5000
const MAX_REPORT_REASON_LENGTH = 500

function canReviewReports(req, res, next) {
  if (!hasRole(req.user, 'super_admin') && !hasRole(req.user, 'dpr')) {
    return res.status(403).json({ success: false, error: 'Not authorized to review reports' })
  }
  next()
}

function isValidObjectId(value) {
  return mongoose.Types.ObjectId.isValid(value)
}

router.put('/public-key', protect, async (req, res) => {
  try {
    const publicKey = normalizeLegacyPublicKey(req.body?.publicKey)

    if (!publicKey) {
      return res.status(400).json({
        success: false,
        error: 'publicKey must be a valid base64-encoded 32-byte NaCl public key'
      })
    }

    // Atomic compare-and-set: a first registration or identical retry succeeds.
    // A different existing key is never overwritten by this legacy endpoint.
    const user = await User.findOneAndUpdate(
      {
        _id: req.user._id,
        $or: [
          { publicKey: null },
          { publicKey: { $exists: false } },
          { publicKey }
        ]
      },
      { $set: { publicKey } },
      { new: true, projection: { _id: 1 } }
    )

    if (user) {
      return res.status(200).json({ success: true, message: 'Public key saved' })
    }

    const existingUser = await User.findById(req.user._id).select('publicKey')
    if (!existingUser) {
      return res.status(404).json({ success: false, error: 'User not found' })
    }

    return res.status(409).json({
      success: false,
      error: 'A different public key is already registered. Key replacement requires the verified key-rotation process.'
    })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: 'Failed to save public key' })
  }
})


router.post('/device-keys', protect, deviceKeyRegistrationLimiter, async (req, res) => {
  const validation = validateDeviceKeyInput(req.body)
  if (!validation.ok) {
    return res.status(400).json({ success: false, error: validation.error })
  }

  const key = validation.value
  let session

  try {
    session = await mongoose.startSession()
    let registered

    await session.withTransaction(async () => {
      const existing = await DeviceKey.findOne({
        userId: req.user._id,
        deviceId: key.deviceId
      }).session(session)

      if (existing) {
        if (
          existing.protocol !== key.protocol ||
          existing.publicKey !== key.publicKey ||
          existing.fingerprint !== key.fingerprint
        ) {
          const conflict = new Error('A different key is already registered for this device. Use the verified key-rotation process.')
          conflict.code = 'DEVICE_KEY_CONFLICT'
          throw conflict
        }
        if (existing.status !== 'active') {
          const revoked = new Error('This device key has been revoked and cannot be reactivated.')
          revoked.code = 'DEVICE_KEY_REVOKED'
          throw revoked
        }
        registered = existing
        return
      }

      const [created] = await DeviceKey.create([{
        userId: req.user._id,
        ...key
      }], { session })

      await incrementDeviceKeySetRevision(req.user._id, session)

      await recordAudit({
        actor: req.user._id,
        action: 'messaging.device_key.registered',
        targetType: 'DeviceKey',
        targetId: created._id,
        metadata: {
          deviceId: key.deviceId,
          protocol: key.protocol,
          fingerprint: key.fingerprint
        },
        ipAddress: req.ip
      }, { session })

      registered = created
    })

    return res.status(201).json({
      success: true,
      data: {
        deviceId: registered.deviceId,
        protocol: registered.protocol,
        publicKey: registered.publicKey,
        fingerprint: registered.fingerprint,
        status: registered.status,
        label: registered.label,
        createdAt: registered.createdAt
      }
    })
  } catch (error) {
    if (error.code === 'DEVICE_KEY_CONFLICT' || error.code === 'DEVICE_KEY_REVOKED') {
      return res.status(409).json({ success: false, error: error.message })
    }

    // Concurrent first registration may win the unique index race.
    if (error.code === 11000) {
      try {
        const existing = await DeviceKey.findOne({
          userId: req.user._id,
          deviceId: key.deviceId
        })
        if (
          existing &&
          existing.status === 'active' &&
          existing.protocol === key.protocol &&
          existing.publicKey === key.publicKey &&
          existing.fingerprint === key.fingerprint
        ) {
          return res.status(200).json({
            success: true,
            data: {
              deviceId: existing.deviceId,
              protocol: existing.protocol,
              publicKey: existing.publicKey,
              fingerprint: existing.fingerprint,
              status: existing.status,
              label: existing.label,
              createdAt: existing.createdAt
            }
          })
        }
        return res.status(409).json({ success: false, error: 'A different or revoked key already exists for this device.' })
      } catch (lookupError) {
        console.error(lookupError)
      }
    }

    console.error(error)
    return res.status(500).json({ success: false, error: 'Device key registration could not be completed' })
  } finally {
    if (session) await session.endSession()
  }
})


router.get('/device-keys', protect, async (req, res) => {
  try {
    const [keys, keySet] = await Promise.all([
      DeviceKey.find({ userId: req.user._id })
        .select('deviceId protocol publicKey fingerprint status label createdAt updatedAt revokedAt')
        .sort({ createdAt: -1 })
        .lean(),
      DeviceKeySet.findOne({ userId: req.user._id }).select('revision').lean()
    ])

    return res.status(200).json({
      success: true,
      count: keys.length,
      revision: keySet?.revision ?? 0,
      data: keys
    })
  } catch (error) {
    console.error(error)
    return res.status(500).json({ success: false, error: 'Device keys could not be retrieved' })
  }
})

router.get('/device-keys/user/:userId', protect, async (req, res) => {
  const { userId } = req.params
  if (!isValidObjectId(userId)) {
    return res.status(400).json({ success: false, error: 'Invalid user ID' })
  }

  try {
    const account = await User.findById(userId).select('_id accountStatus').lean()
    if (!account || account.accountStatus !== 'active') {
      return res.status(404).json({ success: false, error: 'User not found' })
    }

    const includeRevoked = req.query.includeRevoked === 'true'
    const keyQuery = { userId, ...(includeRevoked ? {} : { status: 'active' }) }
    const keyProjection = includeRevoked
      ? 'deviceId protocol publicKey fingerprint status createdAt revokedAt'
      : 'deviceId protocol publicKey fingerprint'

    const [keys, keySet] = await Promise.all([
      DeviceKey.find(keyQuery)
        .select(keyProjection)
        .sort({ createdAt: 1 })
        .lean(),
      DeviceKeySet.findOne({ userId }).select('revision').lean()
    ])

    return res.status(200).json({
      success: true,
      count: keys.length,
      revision: keySet?.revision ?? 0,
      data: keys
    })
  } catch (error) {
    console.error(error)
    return res.status(500).json({ success: false, error: 'User device keys could not be retrieved' })
  }
})

router.delete('/device-keys/:deviceId', protect, async (req, res) => {
  const { deviceId } = req.params
  if (typeof deviceId !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(deviceId)) {
    return res.status(400).json({ success: false, error: 'Invalid device ID' })
  }

  let session
  try {
    session = await mongoose.startSession()
    let revokedKey = null

    await session.withTransaction(async () => {
      const result = await DeviceKey.findOneAndUpdate(
        {
          userId: req.user._id,
          deviceId,
          status: 'active'
        },
        {
          $set: { status: 'revoked', revokedAt: new Date() }
        },
        { new: true, session }
      )

      if (!result) {
        const existing = await DeviceKey.findOne({
          userId: req.user._id,
          deviceId
        }).session(session)

        const error = new Error(existing ? 'This device key is already revoked' : 'Device key not found')
        error.code = existing ? 'DEVICE_KEY_ALREADY_REVOKED' : 'DEVICE_KEY_NOT_FOUND'
        throw error
      }

      await incrementDeviceKeySetRevision(req.user._id, session)

      await recordAudit({
        actor: req.user._id,
        action: 'messaging.device_key.revoked',
        targetType: 'DeviceKey',
        targetId: result._id,
        metadata: {
          deviceId: result.deviceId,
          protocol: result.protocol,
          fingerprint: result.fingerprint
        },
        ipAddress: req.ip
      }, { session })

      revokedKey = result
    })

    return res.status(200).json({
      success: true,
      data: {
        deviceId: revokedKey.deviceId,
        fingerprint: revokedKey.fingerprint,
        status: revokedKey.status,
        revokedAt: revokedKey.revokedAt
      }
    })
  } catch (error) {
    if (error.code === 'DEVICE_KEY_NOT_FOUND') {
      return res.status(404).json({ success: false, error: error.message })
    }
    if (error.code === 'DEVICE_KEY_ALREADY_REVOKED') {
      return res.status(409).json({ success: false, error: error.message })
    }
    console.error(error)
    return res.status(500).json({ success: false, error: 'Device key revocation could not be completed' })
  } finally {
    if (session) await session.endSession()
  }
})

router.get('/public-key/:userId', protect, async (req, res) => {
  try {
    const { userId } = req.params

    if (!isValidObjectId(userId)) {
      return res.status(400).json({ success: false, error: 'Invalid user ID' })
    }

    const user = await User.findById(userId).select('publicKey displayName')

    if (!user || !user.publicKey) {
      return res.status(404).json({
        success: false,
        error: 'This user has no public key registered yet'
      })
    }

    res.status(200).json({
      success: true,
      data: {
        userId: user._id,
        publicKey: user.publicKey
      }
    })
  } catch (error) {
    console.error(error)
    res.status(500).json({ success: false, error: 'Failed to fetch public key' })
  }
})

router.post('/v2', protect, messageLimiter, async (req, res) => {
  const validation = validateV2MessageInput(req.body)
  if (!validation.ok) {
    return res.status(400).json({ success: false, error: validation.error })
  }

  const input = validation.value
  const senderId = req.user._id
  if (input.receiverId === senderId.toString()) {
    return res.status(400).json({ success: false, error: 'You cannot message yourself' })
  }

  let session
  let savedMessage
  let recipient
  try {
    session = await mongoose.startSession()
    await session.withTransaction(async () => {
      const users = await User.find({
        _id: { $in: [senderId, input.receiverId] },
        accountStatus: 'active'
      }).select('_id displayName fcmToken accountStatus').session(session)
      if (users.length !== 2) {
        const error = new Error('Recipient or sender account is unavailable')
        error.code = 'MESSAGE_ACCOUNT_UNAVAILABLE'
        throw error
      }
      recipient = users.find(user => user._id.toString() === input.receiverId)
      const blocked = await Block.findOne({
        blockerId: input.receiverId,
        blockedUserId: senderId
      }).session(session)
      if (blocked) {
        const error = new Error('You cannot message this user')
        error.code = 'MESSAGE_BLOCKED'
        throw error
      }

      // Acquire both fences in stable ObjectId order to serialize against
      // registration/revocation transactions without lock-order inversion.
      const fenceTargets = [
        { userId: senderId, revision: input.senderDeviceKeySetVersion },
        { userId: input.receiverId, revision: input.recipientDeviceKeySetVersion }
      ].sort((a, b) => a.userId.toString().localeCompare(b.userId.toString()))

      for (const target of fenceTargets) {
        await acquireDeviceKeySetFence(target.userId, target.revision, session)
      }

      const activeKeys = await DeviceKey.find({
        userId: { $in: [senderId, input.receiverId] },
        status: 'active',
        protocol: input.protocol
      }).select('userId deviceId protocol fingerprint').session(session).lean()

      const senderKeys = activeKeys.filter(key => key.userId.toString() === senderId.toString())
      const recipientKeys = activeKeys.filter(key => key.userId.toString() === input.receiverId)
      const senderDeviceKey = senderKeys.find(key => key.deviceId === input.senderDeviceId)
      if (!senderDeviceKey) {
        const error = new Error('Sender device is not registered and active')
        error.code = 'MESSAGE_SENDER_DEVICE_INVALID'
        throw error
      }
      if (senderDeviceKey.fingerprint !== input.senderKeyFingerprint) {
        const error = new Error('Sender device fingerprint does not match its registered key')
        error.code = 'MESSAGE_SENDER_FINGERPRINT_MISMATCH'
        throw error
      }
      if (!senderKeys.length || !recipientKeys.length) {
        const error = new Error('Both accounts must have active secure-messaging devices')
        error.code = 'MESSAGE_DEVICE_KEYS_REQUIRED'
        throw error
      }

      const expected = new Map()
      for (const key of [...senderKeys, ...recipientKeys]) {
        if (expected.has(key.deviceId)) {
          const error = new Error('Device identifiers must be globally unique across this conversation')
          error.code = 'MESSAGE_DEVICE_ID_COLLISION'
          throw error
        }
        expected.set(key.deviceId, key.fingerprint)
      }

      if (input.envelopes.length !== expected.size) {
        const error = new Error('Envelope set does not match the current active device set')
        error.code = 'MESSAGE_DEVICE_SET_MISMATCH'
        throw error
      }
      for (const envelope of input.envelopes) {
        if (expected.get(envelope.deviceId) !== envelope.keyFingerprint) {
          const error = new Error('Envelope device or fingerprint does not match an active registered key')
          error.code = 'MESSAGE_ENVELOPE_KEY_MISMATCH'
          throw error
        }
      }

      const [created] = await Message.create([{
        senderId,
        receiverId: input.receiverId,
        encryptionVersion: 2,
        protocol: input.protocol,
        senderDeviceId: input.senderDeviceId,
        senderKeyFingerprint: input.senderKeyFingerprint,
        senderDeviceKeySetVersion: input.senderDeviceKeySetVersion,
        recipientDeviceKeySetVersion: input.recipientDeviceKeySetVersion,
        envelopes: input.envelopes
      }], { session })
      savedMessage = created
    })

    if (recipient?.fcmToken) {
      sendPushNotification(
        recipient.fcmToken,
        'New message',
        `${req.user.displayName} sent you a message`
      )
    }
    return res.status(201).json({ success: true, data: savedMessage })
  } catch (error) {
    const statusByCode = {
      DEVICE_KEY_SET_STALE: 409,
      MESSAGE_ACCOUNT_UNAVAILABLE: 404,
      MESSAGE_BLOCKED: 403,
      MESSAGE_SENDER_DEVICE_INVALID: 403,
      MESSAGE_SENDER_FINGERPRINT_MISMATCH: 409,
      MESSAGE_DEVICE_KEYS_REQUIRED: 409,
      MESSAGE_DEVICE_ID_COLLISION: 409,
      MESSAGE_DEVICE_SET_MISMATCH: 409,
      MESSAGE_ENVELOPE_KEY_MISMATCH: 409
    }
    const status = statusByCode[error.code]
    if (status) return res.status(status).json({ success: false, error: error.message })
    console.error(error)
    return res.status(500).json({ success: false, error: 'Failed to send version 2 message' })
  } finally {
    if (session) await session.endSession()
  }
})

router.post('/', protect, messageLimiter, async (req, res) => {
  try {
    if (req.body?.encryptionVersion !== undefined ||
        req.body?.protocol !== undefined ||
        req.body?.envelopes !== undefined ||
        req.body?.senderDeviceId !== undefined ||
        req.body?.senderKeyFingerprint !== undefined ||
        req.body?.senderDeviceKeySetVersion !== undefined ||
        req.body?.recipientDeviceKeySetVersion !== undefined) {
      return res.status(400).json({
        success: false,
        error: 'Versioned messages must use the version 2 endpoint'
      })
    }
    const {
      receiverId,
      ciphertext,
      nonce,
      senderCiphertext,
      senderNonce
    } = req.body

    if (!receiverId || !ciphertext || !nonce) {
      return res.status(400).json({
        success: false,
        error: 'receiverId, ciphertext, and nonce are required'
      })
    }

    if (!isValidObjectId(receiverId)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid receiver ID'
      })
    }

    if (receiverId === req.user._id.toString()) {
      return res.status(400).json({
        success: false,
        error: 'You cannot message yourself'
      })
    }

    if (typeof ciphertext !== 'string' || typeof nonce !== 'string') {
      return res.status(400).json({
        success: false,
        error: 'ciphertext and nonce must be strings'
      })
    }

    if (!ciphertext.trim() || !nonce.trim()) {
      return res.status(400).json({
        success: false,
        error: 'ciphertext and nonce cannot be empty'
      })
    }

    if (ciphertext.length > MAX_CIPHERTEXT_LENGTH) {
      return res.status(400).json({
        success: false,
        error: 'Encrypted message is too large'
      })
    }

    if (nonce.length > MAX_NONCE_LENGTH) {
      return res.status(400).json({
        success: false,
        error: 'Invalid nonce'
      })
    }

    if (
      senderCiphertext !== undefined &&
      (typeof senderCiphertext !== 'string' || !senderCiphertext.trim())
    ) {
      return res.status(400).json({
        success: false,
        error: 'senderCiphertext must be a non-empty string when provided'
      })
    }

    if (
      senderNonce !== undefined &&
      (typeof senderNonce !== 'string' || !senderNonce.trim())
    ) {
      return res.status(400).json({
        success: false,
        error: 'senderNonce must be a non-empty string when provided'
      })
    }

    if (senderCiphertext !== undefined && senderCiphertext.length > MAX_CIPHERTEXT_LENGTH) {
      return res.status(400).json({
        success: false,
        error: 'Sender encrypted message is too large'
      })
    }

    if (senderNonce !== undefined && senderNonce.length > MAX_NONCE_LENGTH) {
      return res.status(400).json({
        success: false,
        error: 'Invalid sender nonce'
      })
    }

    if ((senderCiphertext === undefined) !== (senderNonce === undefined)) {
      return res.status(400).json({
        success: false,
        error: 'senderCiphertext and senderNonce must be provided together'
      })
    }

    const receiver = await User.findById(receiverId).select('_id displayName fcmToken accountStatus publicKey')

    if (!receiver || receiver.accountStatus !== 'active') {
      return res.status(404).json({
        success: false,
        error: 'Recipient not found'
      })
    }

    if (!receiver.publicKey) {
      return res.status(409).json({
        success: false,
        error: 'Recipient has not enabled secure messaging yet'
      })
    }

    const blocked = await Block.findOne({
      blockerId: receiverId,
      blockedUserId: req.user._id
    })

    if (blocked) {
      return res.status(403).json({
        success: false,
        error: 'You cannot message this user'
      })
    }

    const message = await Message.create({
      senderId: req.user._id,
      receiverId,
      ciphertext: ciphertext.trim(),
      nonce: nonce.trim(),
      senderCiphertext: senderCiphertext?.trim() || null,
      senderNonce: senderNonce?.trim() || null
    })

    // The server never receives plaintext.
    // Both ciphertext copies are encrypted on the client:
    // one for the recipient and one for the sender's own device.
    // Push notification contains no message content.
    if (receiver.fcmToken) {
      sendPushNotification(
        receiver.fcmToken,
        'New message',
        `${req.user.displayName} sent you a message`
      )
    }

    res.status(201).json({
      success: true,
      data: message
    })
  } catch (error) {
    console.error(error)
    res.status(500).json({
      success: false,
      error: 'Failed to send message'
    })
  }
})

router.get('/conversations', protect, async (req, res) => {
  try {
    const messages = await Message.find({
      $or: [
        { senderId: req.user._id },
        { receiverId: req.user._id }
      ]
    })
      .sort({ createdAt: -1 })
      .select('senderId receiverId createdAt isRead')

    const seen = new Map()

    for (const msg of messages) {
      const currentUserId = req.user._id.toString()

      const otherId = msg.senderId.toString() === currentUserId
        ? msg.receiverId.toString()
        : msg.senderId.toString()

      if (!seen.has(otherId)) {
        seen.set(otherId, {
          lastMessageAt: msg.createdAt,
          unread: 0
        })
      }

      if (
        msg.receiverId.toString() === currentUserId &&
        !msg.isRead
      ) {
        seen.get(otherId).unread += 1
      }
    }

    const otherIds = [...seen.keys()]

    if (otherIds.length === 0) {
      return res.status(200).json({
        success: true,
        count: 0,
        data: []
      })
    }

    const users = await User.find({
      _id: { $in: otherIds }
    }).select('displayName department role')

    const data = users
      .map(user => {
        const conversation = seen.get(user._id.toString())

        return {
          userId: user._id,
          displayName: user.displayName,
          department: user.department,
          role: user.role,
          lastMessageAt: conversation.lastMessageAt,
          unread: conversation.unread
        }
      })
      .sort((a, b) => new Date(b.lastMessageAt) - new Date(a.lastMessageAt))

    res.status(200).json({
      success: true,
      count: data.length,
      data
    })
  } catch (error) {
    console.error(error)
    res.status(500).json({
      success: false,
      error: 'Failed to fetch conversations'
    })
  }
})

router.post('/:id/report', protect, async (req, res) => {
  try {
    const { disclosedContent, reason } = req.body

    if (typeof disclosedContent !== 'string' || typeof reason !== 'string') {
      return res.status(400).json({
        success: false,
        error: 'disclosedContent and reason must be strings'
      })
    }

    const safeDisclosedContent = disclosedContent.trim()
    const safeReason = reason.trim()

    if (!safeDisclosedContent || !safeReason) {
      return res.status(400).json({
        success: false,
        error: 'disclosedContent and reason are required'
      })
    }

    if (
      safeDisclosedContent.length > MAX_DISCLOSED_CONTENT_LENGTH ||
      safeReason.length > MAX_REPORT_REASON_LENGTH
    ) {
      return res.status(400).json({
        success: false,
        error: 'Report content exceeds the allowed length'
      })
    }

    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid message ID'
      })
    }

    const message = await Message.findById(req.params.id)

    if (!message) {
      return res.status(404).json({
        success: false,
        error: 'Message not found'
      })
    }

    if (message.receiverId.toString() !== req.user._id.toString()) {
      return res.status(403).json({
        success: false,
        error: 'You can only report messages sent to you'
      })
    }

    await Report.create({
      reporterId: req.user._id,
      reportedUserId: message.senderId,
      messageId: message._id,
      disclosedContent: safeDisclosedContent,
      reason: safeReason
    })

    res.status(201).json({
      success: true,
      message: 'Report submitted. Admin will review it.'
    })
  } catch (error) {
    console.error(error)
    res.status(500).json({
      success: false,
      error: 'Failed to submit report'
    })
  }
})

router.get('/:userId/block', protect, async (req, res) => {
  try {
    const { userId } = req.params

    if (!isValidObjectId(userId)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid user ID'
      })
    }

    if (userId === req.user._id.toString()) {
      return res.status(400).json({
        success: false,
        error: 'You cannot check your own block status'
      })
    }

    const blocked = await Block.exists({
      blockerId: req.user._id,
      blockedUserId: userId
    })

    res.status(200).json({
      success: true,
      data: {
        blocked: Boolean(blocked)
      }
    })
  } catch (error) {
    console.error(error)
    res.status(500).json({
      success: false,
      error: 'Failed to check block status'
    })
  }
})

router.post('/:userId/block', protect, async (req, res) => {
  try {
    const { userId } = req.params

    if (!isValidObjectId(userId)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid user ID'
      })
    }

    if (userId === req.user._id.toString()) {
      return res.status(400).json({
        success: false,
        error: 'You cannot block yourself'
      })
    }

    const user = await User.findById(userId).select('_id')

    if (!user) {
      return res.status(404).json({
        success: false,
        error: 'User not found'
      })
    }

    const existing = await Block.findOne({
      blockerId: req.user._id,
      blockedUserId: userId
    })

    if (existing) {
      return res.status(400).json({
        success: false,
        error: 'Already blocked'
      })
    }

    await Block.create({
      blockerId: req.user._id,
      blockedUserId: userId
    })

    res.status(200).json({
      success: true,
      message: 'User blocked'
    })
  } catch (error) {
    console.error(error)
    res.status(500).json({
      success: false,
      error: 'Failed to block user'
    })
  }
})

router.delete('/:userId/block', protect, async (req, res) => {
  try {
    const { userId } = req.params

    if (!isValidObjectId(userId)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid user ID'
      })
    }

    const result = await Block.deleteOne({
      blockerId: req.user._id,
      blockedUserId: userId
    })

    if (result.deletedCount === 0) {
      return res.status(400).json({
        success: false,
        error: 'You have not blocked this user'
      })
    }

    res.status(200).json({
      success: true,
      message: 'User unblocked'
    })
  } catch (error) {
    console.error(error)
    res.status(500).json({
      success: false,
      error: 'Failed to unblock user'
    })
  }
})

router.get('/admin/reports', protect, canReviewReports, async (req, res) => {
  try {
    const reports = await Report.find({ status: 'pending' })
      .populate('reporterId', 'displayName email')
      .populate('reportedUserId', 'displayName email department')
      .sort({ createdAt: -1 })

    res.status(200).json({
      success: true,
      count: reports.length,
      data: reports
    })
  } catch (error) {
    console.error(error)
    res.status(500).json({
      success: false,
      error: 'Failed to fetch reports'
    })
  }
})

router.get('/:userId', protect, async (req, res) => {
  try {
    const { userId } = req.params

    if (!isValidObjectId(userId)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid user ID'
      })
    }

    if (userId === req.user._id.toString()) {
      return res.status(400).json({
        success: false,
        error: 'You cannot open a conversation with yourself'
      })
    }

    const otherUser = await User.findById(userId).select('_id')

    if (!otherUser) {
      return res.status(404).json({
        success: false,
        error: 'User not found'
      })
    }

    const messages = await Message.find({
      $or: [
        {
          senderId: req.user._id,
          receiverId: userId
        },
        {
          senderId: userId,
          receiverId: req.user._id
        }
      ]
    }).sort({ createdAt: 1 })

    await Message.updateMany(
      {
        senderId: userId,
        receiverId: req.user._id,
        isRead: false
      },
      {
        $set: { isRead: true }
      }
    )

    res.status(200).json({
      success: true,
      count: messages.length,
      data: messages
    })
  } catch (error) {
    console.error(error)
    res.status(500).json({
      success: false,
      error: 'Failed to fetch messages'
    })
  }
})

module.exports = router
