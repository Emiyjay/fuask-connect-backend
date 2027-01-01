const express = require('express')
const mongoose = require('mongoose')
const rateLimit = require('express-rate-limit')
const router = express.Router()

const User = require('../models/User')
const Connection = require('../models/Connection')
const Block = require('../models/Block')
const { protect } = require('../middleware/auth')
const { pairKeyFor, isBlockedEitherWay } = require('../utils/connectionAccess')

const requestLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many connection requests. Try again later.' }
})

router.use(protect)
router.use((req, res, next) => {
  if (req.user.role !== 'student' || !req.user.isVerified) {
    return res.status(403).json({ success: false, error: 'Verified student accounts only' })
  }
  next()
})

function validId(value) {
  return mongoose.isValidObjectId(value)
}

function publicUser(user) {
  return {
    userId: user._id,
    displayName: user.displayName,
    role: user.role,
    department: user.department || null,
    faculty: user.faculty || null,
    level: user.level || null
  }
}

// Discover active, verified campus accounts. Search is name-only; department is
// optional context, never a discovery query field. Matriculation numbers stay private.
router.get('/discover', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim()
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 20, 1), 40)
    if (q.length > 60) return res.status(400).json({ success: false, error: 'Search query is too long' })
    const filter = {
      _id: { $ne: req.user._id },
      accountStatus: 'active',
      isVerified: true,
      role: 'student'
    }
    if (q.length >= 2) {
      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      filter.displayName = new RegExp(escaped, 'i')
    }
    const users = await User.find(filter)
      .select('displayName role department faculty enrollmentYear programDuration')
      .sort({ displayName: 1 })
      .limit(limit)
    const ids = users.map(user => user._id)
    const existing = ids.length ? await Connection.find({
      pairKey: { $in: ids.map(id => pairKeyFor(req.user._id, id)) }
    }).select('requesterId recipientId status') : []
    const byPair = new Map(existing.map(item => [pairKeyFor(item.requesterId, item.recipientId), item]))
    const blocked = ids.length ? await Block.find({
      $or: [
        { blockerId: req.user._id, blockedUserId: { $in: ids } },
        { blockedUserId: req.user._id, blockerId: { $in: ids } }
      ]
    }).select('blockerId blockedUserId') : []
    const blockedIds = new Set(blocked.map(item =>
      item.blockerId.toString() === req.user._id.toString()
        ? item.blockedUserId.toString()
        : item.blockerId.toString()
    ))
    const data = users.map(user => {
      const relation = byPair.get(pairKeyFor(req.user._id, user._id))
      let connectionStatus = 'none'
      if (blockedIds.has(user._id.toString())) connectionStatus = 'unavailable'
      else if (relation?.status === 'accepted') connectionStatus = 'connected'
      else if (relation?.status === 'pending') connectionStatus = relation.requesterId.toString() === req.user._id.toString() ? 'sent' : 'received'
      return { ...publicUser(user), connectionStatus }
    })
    res.json({ success: true, count: data.length, data })
  } catch {
    res.status(500).json({ success: false, error: 'Failed to discover students' })
  }
})

router.post('/requests/:userId', requestLimiter, async (req, res) => {
  try {
    const { userId } = req.params
    if (!validId(userId)) return res.status(400).json({ success: false, error: 'Invalid user ID' })
    if (userId === req.user._id.toString()) return res.status(400).json({ success: false, error: 'You cannot connect with yourself' })
    const recipient = await User.findOne({ _id: userId, accountStatus: 'active', isVerified: true, role: 'student' }).select('_id')
    if (!recipient) return res.status(404).json({ success: false, error: 'Verified active user not found' })
    if (await isBlockedEitherWay(req.user._id, recipient._id)) return res.status(403).json({ success: false, error: 'Connection is unavailable' })

    const pairKey = pairKeyFor(req.user._id, recipient._id)
    const existing = await Connection.findOne({ pairKey })
    if (existing?.status === 'accepted') return res.status(409).json({ success: false, error: 'You are already connected' })
    if (existing?.status === 'pending') {
      if (existing.requesterId.toString() === req.user._id.toString()) return res.status(409).json({ success: false, error: 'Connection request already sent' })
      return res.status(409).json({ success: false, error: 'This user has already sent you a request. Accept or decline it.' })
    }

    let connection
    if (existing) {
      connection = await Connection.findOneAndUpdate(
        { _id: existing._id, status: { $in: ['declined', 'cancelled', 'removed'] } },
        { $set: { requesterId: req.user._id, recipientId: recipient._id, status: 'pending', respondedAt: null } },
        { new: true }
      )
      if (!connection) return res.status(409).json({ success: false, error: 'Connection changed. Refresh and try again.' })
    } else {
      try {
        connection = await Connection.create({ requesterId: req.user._id, recipientId: recipient._id, pairKey, status: 'pending' })
      } catch (error) {
        if (error.code === 11000) return res.status(409).json({ success: false, error: 'A connection request already exists. Refresh and try again.' })
        throw error
      }
    }
    res.status(201).json({ success: true, data: { requestId: connection._id, status: connection.status } })
  } catch {
    res.status(500).json({ success: false, error: 'Failed to send connection request' })
  }
})

router.get('/requests', async (req, res) => {
  try {
    const [incoming, outgoing] = await Promise.all([
      Connection.find({ recipientId: req.user._id, status: 'pending' }).populate('requesterId', 'displayName role department faculty enrollmentYear programDuration').sort({ createdAt: -1 }),
      Connection.find({ requesterId: req.user._id, status: 'pending' }).populate('recipientId', 'displayName role department faculty enrollmentYear programDuration').sort({ createdAt: -1 })
    ])
    res.json({
      success: true,
      data: {
        incoming: incoming.filter(item => item.requesterId).map(item => ({ requestId: item._id, createdAt: item.createdAt, user: publicUser(item.requesterId) })),
        outgoing: outgoing.filter(item => item.recipientId).map(item => ({ requestId: item._id, createdAt: item.createdAt, user: publicUser(item.recipientId) }))
      }
    })
  } catch {
    res.status(500).json({ success: false, error: 'Failed to load connection requests' })
  }
})

router.post('/requests/:requestId/accept', async (req, res) => {
  try {
    if (!validId(req.params.requestId)) return res.status(400).json({ success: false, error: 'Invalid request ID' })
    const pending = await Connection.findOne({
      _id: req.params.requestId,
      recipientId: req.user._id,
      status: 'pending'
    }).select('requesterId recipientId')
    if (!pending) return res.status(404).json({ success: false, error: 'Pending request not found' })
    if (await isBlockedEitherWay(pending.requesterId, pending.recipientId)) {
      return res.status(403).json({ success: false, error: 'Connection is unavailable because one account has blocked the other' })
    }
    const connection = await Connection.findOneAndUpdate(
      { _id: req.params.requestId, recipientId: req.user._id, status: 'pending' },
      { $set: { status: 'accepted', respondedAt: new Date() } },
      { new: true }
    )
    if (!connection) return res.status(409).json({ success: false, error: 'Connection request changed. Refresh and try again.' })
    res.json({ success: true, data: { requestId: connection._id, status: connection.status } })
  } catch {
    res.status(500).json({ success: false, error: 'Failed to accept request' })
  }
})

router.post('/requests/:requestId/decline', async (req, res) => {
  try {
    if (!validId(req.params.requestId)) return res.status(400).json({ success: false, error: 'Invalid request ID' })
    const connection = await Connection.findOneAndUpdate(
      { _id: req.params.requestId, recipientId: req.user._id, status: 'pending' },
      { $set: { status: 'declined', respondedAt: new Date() } },
      { new: true }
    )
    if (!connection) return res.status(404).json({ success: false, error: 'Pending request not found' })
    res.json({ success: true, data: { requestId: connection._id, status: connection.status } })
  } catch {
    res.status(500).json({ success: false, error: 'Failed to decline request' })
  }
})

router.delete('/requests/:requestId', async (req, res) => {
  try {
    if (!validId(req.params.requestId)) return res.status(400).json({ success: false, error: 'Invalid request ID' })
    const connection = await Connection.findOneAndUpdate(
      { _id: req.params.requestId, requesterId: req.user._id, status: 'pending' },
      { $set: { status: 'cancelled', respondedAt: new Date() } },
      { new: true }
    )
    if (!connection) return res.status(404).json({ success: false, error: 'Pending request not found' })
    res.json({ success: true, data: { requestId: connection._id, status: connection.status } })
  } catch {
    res.status(500).json({ success: false, error: 'Failed to cancel request' })
  }
})

router.get('/', async (req, res) => {
  try {
    const links = await Connection.find({
      pairKey: { $exists: true },
      status: 'accepted',
      $or: [{ requesterId: req.user._id }, { recipientId: req.user._id }]
    }).sort({ respondedAt: -1 })
    const otherIds = links.map(item => item.requesterId.toString() === req.user._id.toString() ? item.recipientId : item.requesterId)
    const users = await User.find({ _id: { $in: otherIds }, accountStatus: 'active', isVerified: true, role: 'student' })
      .select('displayName role department faculty enrollmentYear programDuration')
    const byId = new Map(users.map(user => [user._id.toString(), user]))
    const blocked = otherIds.length ? await Block.find({
      $or: [
        { blockerId: req.user._id, blockedUserId: { $in: otherIds } },
        { blockedUserId: req.user._id, blockerId: { $in: otherIds } }
      ]
    }).select('blockerId blockedUserId') : []
    const blockedIds = new Set(blocked.map(item =>
      item.blockerId.toString() === req.user._id.toString()
        ? item.blockedUserId.toString()
        : item.blockerId.toString()
    ))
    const data = links.map(item => {
      const id = item.requesterId.toString() === req.user._id.toString() ? item.recipientId : item.requesterId
      const user = byId.get(id.toString())
      return user && !blockedIds.has(id.toString()) ? { connectionId: item._id, connectedAt: item.respondedAt, user: publicUser(user) } : null
    }).filter(Boolean)
    res.json({ success: true, count: data.length, data })
  } catch {
    res.status(500).json({ success: false, error: 'Failed to load connections' })
  }
})

router.get('/status/:userId', async (req, res) => {
  try {
    if (!validId(req.params.userId)) return res.status(400).json({ success: false, error: 'Invalid user ID' })
    const connection = await Connection.findOne({ pairKey: pairKeyFor(req.user._id, req.params.userId) }).select('requesterId status')
    let status = connection?.status || 'none'
    if (status === 'pending') status = connection.requesterId.toString() === req.user._id.toString() ? 'sent' : 'received'
    if (await isBlockedEitherWay(req.user._id, req.params.userId)) status = 'unavailable'
    res.json({ success: true, data: { status } })
  } catch {
    res.status(500).json({ success: false, error: 'Failed to load connection status' })
  }
})

router.delete('/:userId', async (req, res) => {
  try {
    if (!validId(req.params.userId)) return res.status(400).json({ success: false, error: 'Invalid user ID' })
    const connection = await Connection.findOneAndUpdate(
      { pairKey: pairKeyFor(req.user._id, req.params.userId), status: 'accepted' },
      { $set: { status: 'removed', respondedAt: new Date() } },
      { new: true }
    )
    if (!connection) return res.status(404).json({ success: false, error: 'Accepted connection not found' })
    res.json({ success: true, message: 'Connection removed' })
  } catch {
    res.status(500).json({ success: false, error: 'Failed to remove connection' })
  }
})

module.exports = router
