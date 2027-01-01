const express = require('express')
const mongoose = require('mongoose')
const router = express.Router()
const rateLimit = require('express-rate-limit')
const axios = require('axios')

const Message = require('../models/Message')
const User = require('../models/User')
const Report = require('../models/Report')
const Block = require('../models/Block')
const { protect } = require('../middleware/auth')
const { sendPushNotification } = require('../utils/sendPush')
const { isValidNaClPublicKey } = require('../utils/validatePublicKey')
const { registerPublicKey } = require('../utils/registerPublicKey')
const { canMessage } = require('../utils/connectionAccess')

const messageLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  message: { success: false, error: 'Sending too fast. Slow down.' }
})

const MAX_CIPHERTEXT_LENGTH = 10000
const MAX_NONCE_LENGTH = 1000

const MediaAttachment = require('../models/MediaAttachment')
const mediaLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many media uploads. Try again later.' }
})
const MAX_MEDIA_BYTES = 3 * 1024 * 1024
const ALLOWED_MEDIA_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/gif',
  'application/pdf', 'text/plain',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/wav', 'audio/webm', 'audio/ogg', 'audio/3gpp'
])
function decodeCanonicalBase64(value) {
  if (typeof value !== 'string' || !value || value.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return null
  const decoded = Buffer.from(value, 'base64')
  return decoded.toString('base64') === value ? decoded : null
}

function canReviewReports(req, res, next) {
  if (!['super_admin', 'dpr'].includes(req.user.role)) {
    return res.status(403).json({ success: false, error: 'Not authorized to review reports' })
  }
  next()
}

function isValidObjectId(value) {
  return mongoose.Types.ObjectId.isValid(value)
}

router.put('/public-key', protect, async (req, res) => {
  try {
    const { publicKey } = req.body

    if (!isValidNaClPublicKey(publicKey)) {
      return res.status(400).json({
        success: false,
        error: 'publicKey must be a valid 32-byte base64-encoded NaCl public key'
      })
    }

    const registered = await registerPublicKey(User, req.user._id, publicKey)

    if (!registered) {
      return res.status(409).json({
        success: false,
        error: 'A different messaging key is already registered. Key replacement requires an explicit recovery process.'
      })
    }

    res.status(200).json({ success: true, message: 'Public key saved' })
  } catch (error) {
    console.error('Internal operation failed')
    res.status(500).json({ success: false, error: 'Failed to save public key' })
  }
})

router.get('/public-key/:userId', protect, async (req, res) => {
  try {
    const { userId } = req.params

    if (!isValidObjectId(userId)) {
      return res.status(400).json({ success: false, error: 'Invalid user ID' })
    }

    if (!await canMessage(req.user._id, userId)) {
      return res.status(403).json({ success: false, error: 'Accept a connection request before accessing secure messaging keys' })
    }

    const user = await User.findById(userId).select('publicKey displayName')

    if (!user || !isValidNaClPublicKey(user.publicKey)) {
      return res.status(404).json({
        success: false,
        error: 'This user has no valid public key registered yet'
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
    console.error('Internal operation failed')
    res.status(500).json({ success: false, error: 'Failed to fetch public key' })
  }
})

router.post('/', protect, messageLimiter, async (req, res) => {
  try {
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

    if (!await canMessage(req.user._id, receiverId)) {
      return res.status(403).json({ success: false, error: 'You can message only accepted connections' })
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
    console.error('Internal operation failed')
    res.status(500).json({
      success: false,
      error: 'Failed to send message'
    })
  }
})



const gifSearchLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'GIF search limit reached. Try again later.' }
})

router.get('/gifs/search', protect, gifSearchLimiter, async (req, res) => {
  try {
    const query = String(req.query.q || '').trim()
    if (query.length < 2 || query.length > 80) {
      return res.status(400).json({ success: false, error: 'Enter a GIF search between 2 and 80 characters' })
    }
    if (!process.env.TENOR_API_KEY) {
      return res.status(503).json({ success: false, error: 'GIF search is not configured yet' })
    }
    const response = await axios.get('https://tenor.googleapis.com/v2/search', {
      params: {
        q: query,
        key: process.env.TENOR_API_KEY,
        client_key: 'fuask-connect',
        limit: 16,
        contentfilter: 'high',
        media_filter: 'gif,tinygif'
      },
      timeout: 7000
    })
    const data = (response.data?.results || []).map(item => {
      const formats = item.media_formats || {}
      const gifUrl = formats.gif?.url || formats.tinygif?.url
      const previewUrl = formats.tinygif?.url || gifUrl
      if (!gifUrl || !/^https:\/\/media\.tenor\.com\//i.test(gifUrl)) return null
      return { id: String(item.id), title: String(item.content_description || 'GIF').slice(0, 80), url: gifUrl, previewUrl }
    }).filter(Boolean)
    res.set('Cache-Control', 'private, max-age=60')
    res.json({ success: true, count: data.length, data })
  } catch {
    res.status(502).json({ success: false, error: 'GIF search provider is temporarily unavailable' })
  }
})

router.post('/attachments/:userId', protect, mediaLimiter, async (req, res) => {
  try {
    const { userId } = req.params
    const { ciphertext, nonce, senderCiphertext, senderNonce, fileName, mimeType, fileSize, mediaKind, durationMs } = req.body || {}
    if (!isValidObjectId(userId) || userId === req.user._id.toString()) {
      return res.status(400).json({ success: false, error: 'A valid recipient is required' })
    }
    if (!await canMessage(req.user._id, userId)) {
      return res.status(403).json({ success: false, error: 'You can send media only to accepted connections' })
    }
    if (!['image', 'file', 'voice'].includes(mediaKind) || !ALLOWED_MEDIA_TYPES.has(mimeType)) {
      return res.status(400).json({ success: false, error: 'Unsupported media type' })
    }
    if (!Number.isInteger(fileSize) || fileSize < 1 || fileSize > MAX_MEDIA_BYTES) {
      return res.status(413).json({ success: false, error: 'Media must be 3 MB or smaller' })
    }
    if (typeof fileName !== 'string' || !fileName.trim() || fileName.length > 160 || !/^[A-Za-z0-9][A-Za-z0-9._ -]{0,159}$/.test(fileName.trim())) {
      return res.status(400).json({ success: false, error: 'Invalid file name' })
    }
    if (mediaKind === 'image' && !mimeType.startsWith('image/')) {
      return res.status(400).json({ success: false, error: 'Image attachments require an image file' })
    }
    if (mediaKind === 'voice' && (!mimeType.startsWith('audio/') || !Number.isInteger(durationMs) || durationMs < 1 || durationMs > 300000)) {
      return res.status(400).json({ success: false, error: 'Voice notes must be audio and no longer than five minutes' })
    }
    const recipientCipher = decodeCanonicalBase64(ciphertext)
    const recipientNonce = decodeCanonicalBase64(nonce)
    const senderCipher = decodeCanonicalBase64(senderCiphertext)
    const senderNonceBytes = decodeCanonicalBase64(senderNonce)
    if (!recipientCipher || !recipientNonce || !senderCipher || !senderNonceBytes ||
        recipientNonce.length !== 24 || senderNonceBytes.length !== 24 ||
        recipientCipher.length !== fileSize + 16 || senderCipher.length !== fileSize + 16) {
      return res.status(400).json({ success: false, error: 'Invalid encrypted media envelope' })
    }
    const attachment = await MediaAttachment.create({
      senderId: req.user._id, receiverId: userId,
      ciphertext, nonce, senderCiphertext, senderNonce,
      fileName: fileName.trim(), mimeType, fileSize, mediaKind,
      durationMs: mediaKind === 'voice' ? durationMs : null
    })
    const message = await Message.create({
      senderId: req.user._id, receiverId: userId,
      ciphertext: 'media-attachment', nonce: 'media-attachment',
      senderCiphertext: 'media-attachment', senderNonce: 'media-attachment',
      kind: 'attachment', attachmentId: attachment._id,
      fileName: attachment.fileName, mimeType, fileSize, mediaKind,
      durationMs: attachment.durationMs
    })
    res.status(201).json({ success: true, data: { message, attachmentId: attachment._id } })
  } catch (error) {
    console.error('Internal operation failed')
    res.status(500).json({ success: false, error: 'Failed to send encrypted media' })
  }
})

router.get('/attachments/:attachmentId', protect, async (req, res) => {
  try {
    if (!isValidObjectId(req.params.attachmentId)) {
      return res.status(400).json({ success: false, error: 'Invalid attachment ID' })
    }
    const attachment = await MediaAttachment.findById(req.params.attachmentId)
      .select('+ciphertext +nonce +senderCiphertext +senderNonce')
    if (!attachment) return res.status(404).json({ success: false, error: 'Attachment not found' })
    const currentId = req.user._id.toString()
    const senderId = attachment.senderId.toString()
    const receiverId = attachment.receiverId.toString()
    if (currentId !== senderId && currentId !== receiverId) {
      return res.status(403).json({ success: false, error: 'You cannot access this attachment' })
    }
    if (!await canMessage(attachment.senderId, attachment.receiverId)) {
      return res.status(403).json({ success: false, error: 'This connection is no longer available' })
    }
    res.set('Cache-Control', 'private, no-store')
    res.json({ success: true, data: {
      ciphertext: currentId === senderId ? attachment.senderCiphertext : attachment.ciphertext,
      nonce: currentId === senderId ? attachment.senderNonce : attachment.nonce,
      fileName: attachment.fileName, mimeType: attachment.mimeType,
      fileSize: attachment.fileSize, mediaKind: attachment.mediaKind,
      durationMs: attachment.durationMs
    } })
  } catch {
    res.status(500).json({ success: false, error: 'Failed to retrieve encrypted media' })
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

    const counterpartIds = [...new Set(messages.map(msg =>
      msg.senderId.toString() === req.user._id.toString() ? msg.receiverId.toString() : msg.senderId.toString()
    ))]
    const allowedIds = new Set((await Promise.all(counterpartIds.map(async id =>
      await canMessage(req.user._id, id) ? id : null
    ))).filter(Boolean))

    const seen = new Map()

    for (const msg of messages) {
      const currentUserId = req.user._id.toString()

      const otherId = msg.senderId.toString() === currentUserId
        ? msg.receiverId.toString()
        : msg.senderId.toString()
      if (!allowedIds.has(otherId)) continue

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
    console.error('Internal operation failed')
    res.status(500).json({
      success: false,
      error: 'Failed to fetch conversations'
    })
  }
})

router.post('/:id/report', protect, async (req, res) => {
  try {
    const { disclosedContent, reason } = req.body

    if (!disclosedContent || !reason) {
      return res.status(400).json({
        success: false,
        error: 'disclosedContent and reason are required'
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
      disclosedContent,
      reason
    })

    res.status(201).json({
      success: true,
      message: 'Report submitted. Admin will review it.'
    })
  } catch (error) {
    console.error('Internal operation failed')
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
    console.error('Internal operation failed')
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
    console.error('Internal operation failed')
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
    console.error('Internal operation failed')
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
    console.error('Internal operation failed')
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

    if (!await canMessage(req.user._id, userId)) {
      return res.status(403).json({ success: false, error: 'You can open conversations only with accepted connections' })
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
    console.error('Internal operation failed')
    res.status(500).json({
      success: false,
      error: 'Failed to fetch messages'
    })
  }
})

module.exports = router
