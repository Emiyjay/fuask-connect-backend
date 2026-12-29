const express = require('express')
const mongoose = require('mongoose')
const Notification = require('../models/Notification')
const { protect } = require('../middleware/auth')
function parseLimit(value) {
  if (value === undefined) return 20
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return 20
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed < 1) return 20
  return Math.min(parsed, 50)
}
function parseCursor(before, beforeId) {
  if (!before && !beforeId) return { valid: true, filter: null }
  if (!before || !beforeId || !mongoose.isValidObjectId(beforeId)) return { valid: false }
  const createdAt = new Date(before)
  if (Number.isNaN(createdAt.getTime()) || createdAt.toISOString() !== before) return { valid: false }
  return { valid: true, filter: { $or: [{ createdAt: { $lt: createdAt } }, { createdAt, _id: { $lt: beforeId } }] } }
}
function createNotificationRouter({ NotificationModel = Notification, protectMiddleware = protect } = {}) {
  const router = express.Router()
  router.use(protectMiddleware)
  router.get('/', async (req, res) => {
    try {
      const limit = parseLimit(req.query.limit)
      const filter = { recipient: req.user._id }
      if (req.query.unread === 'true') filter.readAt = null
      const cursor = parseCursor(req.query.before, req.query.beforeId)
      if (!cursor.valid) return res.status(400).json({ success: false, error: 'Invalid notification cursor' })
      if (cursor.filter) filter.$and = [cursor.filter]
      const notifications = await NotificationModel.find(filter).select('category priority title body actionPath sourceType sourceId readAt createdAt').sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean()
      const hasMore = notifications.length > limit
      const data = hasMore ? notifications.slice(0, limit) : notifications
      const lastItem = data[data.length - 1]
      res.json({ success: true, data, pagination: { limit, hasMore, nextBefore: hasMore ? lastItem.createdAt.toISOString() : null, nextBeforeId: hasMore ? String(lastItem._id) : null } })
    } catch (error) { console.error('Notification inbox error:', { errorName: error?.name || 'Error', errorCode: error?.code || undefined }); res.status(500).json({ success: false, error: 'Failed to load notifications' }) }
  })
  router.get('/unread-count', async (req, res) => {
    try { const count = await NotificationModel.countDocuments({ recipient: req.user._id, readAt: null }); res.json({ success: true, count }) }
    catch (error) { console.error('Notification unread-count error:', { errorName: error?.name || 'Error', errorCode: error?.code || undefined }); res.status(500).json({ success: false, error: 'Failed to load unread notification count' }) }
  })
  router.patch('/read-all', async (req, res) => {
    try { const result = await NotificationModel.updateMany({ recipient: req.user._id, readAt: null }, { $set: { readAt: new Date() } }); res.json({ success: true, modifiedCount: result.modifiedCount }) }
    catch (error) { console.error('Notification mark-all-read error:', { errorName: error?.name || 'Error', errorCode: error?.code || undefined }); res.status(500).json({ success: false, error: 'Failed to mark notifications as read' }) }
  })
  router.patch('/:id/read', async (req, res) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, error: 'Invalid notification ID' })
      const notification = await NotificationModel.findOneAndUpdate({ _id: req.params.id, recipient: req.user._id }, { $set: { readAt: new Date() } }, { new: true }).select('category priority title body actionPath sourceType sourceId readAt createdAt')
      if (!notification) return res.status(404).json({ success: false, error: 'Notification not found' })
      res.json({ success: true, data: notification })
    } catch (error) { console.error('Notification mark-read error:', { errorName: error?.name || 'Error', errorCode: error?.code || undefined }); res.status(500).json({ success: false, error: 'Failed to mark notification as read' }) }
  })
  return router
}
module.exports = createNotificationRouter()
module.exports.createNotificationRouter = createNotificationRouter
module.exports.parseCursor = parseCursor
module.exports.parseLimit = parseLimit
