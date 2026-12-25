const express = require('express')
const mongoose = require('mongoose')
const router = express.Router()

const Notification = require('../models/Notification')
const { protect } = require('../middleware/auth')

router.use(protect)

function parseLimit(value) {
  const parsed = Number.parseInt(value, 10)
  if (!Number.isInteger(parsed) || parsed < 1) return 20
  return Math.min(parsed, 50)
}

// Return only notifications belonging to the authenticated user.
router.get('/', async (req, res) => {
  try {
    const limit = parseLimit(req.query.limit)
    const filter = { recipient: req.user._id }
    if (req.query.unread === 'true') filter.readAt = null

    if (req.query.before) {
      const before = new Date(req.query.before)
      if (Number.isNaN(before.getTime())) {
        return res.status(400).json({ success: false, error: 'Invalid before cursor' })
      }
      filter.createdAt = { $lt: before }
    }

    const notifications = await Notification.find(filter)
      .select('category priority title body actionPath sourceType sourceId readAt createdAt')
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .lean()

    const hasMore = notifications.length > limit
    const data = hasMore ? notifications.slice(0, limit) : notifications
    res.json({
      success: true,
      data,
      pagination: {
        limit,
        hasMore,
        nextBefore: hasMore ? data[data.length - 1].createdAt : null
      }
    })
  } catch (error) {
    console.error('Notification inbox error:', error)
    res.status(500).json({ success: false, error: 'Failed to load notifications' })
  }
})

router.get('/unread-count', async (req, res) => {
  try {
    const count = await Notification.countDocuments({ recipient: req.user._id, readAt: null })
    res.json({ success: true, count })
  } catch (error) {
    console.error('Notification unread-count error:', error)
    res.status(500).json({ success: false, error: 'Failed to load unread notification count' })
  }
})

router.patch('/read-all', async (req, res) => {
  try {
    const result = await Notification.updateMany(
      { recipient: req.user._id, readAt: null },
      { $set: { readAt: new Date() } }
    )
    res.json({ success: true, modifiedCount: result.modifiedCount })
  } catch (error) {
    console.error('Notification mark-all-read error:', error)
    res.status(500).json({ success: false, error: 'Failed to mark notifications as read' })
  }
})

router.patch('/:id/read', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, error: 'Invalid notification ID' })
    }

    const notification = await Notification.findOneAndUpdate(
      { _id: req.params.id, recipient: req.user._id },
      { $set: { readAt: new Date() } },
      { new: true }
    ).select('category priority title body actionPath sourceType sourceId readAt createdAt')

    if (!notification) {
      return res.status(404).json({ success: false, error: 'Notification not found' })
    }

    res.json({ success: true, data: notification })
  } catch (error) {
    console.error('Notification mark-read error:', error)
    res.status(500).json({ success: false, error: 'Failed to mark notification as read' })
  }
})

module.exports = router
