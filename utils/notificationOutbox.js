const NotificationOutbox = require('../models/NotificationOutbox')

async function enqueueNotification({ eventKey, type, payload }) {
  if (!eventKey || !type || !payload) throw new Error('Notification outbox event is incomplete')
  try {
    await NotificationOutbox.updateOne(
      { eventKey },
      { $setOnInsert: { eventKey, type, payload, status: 'pending', nextAttemptAt: new Date() } },
      { upsert: true }
    )
  } catch (error) {
    // A concurrent publisher may win the unique eventKey insert.
    if (error.code !== 11000) throw error
  }
}

module.exports = { enqueueNotification }
