const NotificationOutbox = require('../models/NotificationOutbox')
const { createLevelNotifications } = require('./academicNotifications')
const { createAnnouncementNotifications } = require('./announcementNotifications')

const POLL_INTERVAL_MS = 5000
const LOCK_TIMEOUT_MS = 2 * 60 * 1000
const BASE_RETRY_MS = 5000
const MAX_RETRY_MS = 60 * 60 * 1000
function getRetryDelayMs(attempt) {
  const exponent = Math.max(0, Number(attempt || 1) - 1)
  return Math.min(BASE_RETRY_MS * (2 ** exponent), MAX_RETRY_MS)
}

let timer = null
let running = false

async function deliver(job) {
  if (job.type === 'academic') return createLevelNotifications(job.payload)
  if (job.type === 'announcement') return createAnnouncementNotifications(job.payload)
  throw new Error(`Unsupported notification outbox type: ${job.type}`)
}

async function processOne() {
  const now = new Date()
  const staleLock = new Date(now.getTime() - LOCK_TIMEOUT_MS)
  const job = await NotificationOutbox.findOneAndUpdate(
    {
      $or: [
        { status: 'pending', nextAttemptAt: { $lte: now } },
        { status: 'processing', lockedAt: { $lte: staleLock } }
      ]
    },
    {
      $set: { status: 'processing', lockedAt: now },
      $inc: { attempts: 1 }
    },
    { new: true, sort: { nextAttemptAt: 1, createdAt: 1 } }
  )
  if (!job) return false

  try {
    await deliver(job)
    await NotificationOutbox.updateOne(
      { _id: job._id, status: 'processing', lockedAt: now },
      { $set: { status: 'completed', completedAt: new Date(), lockedAt: null, lastError: null } }
    )
  } catch (error) {
    const exhausted = job.attempts >= job.maxAttempts
    const delay = getRetryDelayMs(job.attempts)
    await NotificationOutbox.updateOne(
      { _id: job._id, status: 'processing', lockedAt: now },
      {
        $set: {
          status: exhausted ? 'failed' : 'pending',
          nextAttemptAt: new Date(Date.now() + delay),
          lockedAt: null,
          lastError: String(error.message || error).slice(0, 1000)
        }
      }
    )
    console.error('Notification outbox delivery failed:', job.eventKey, error.message || error)
  }
  return true
}

async function tick() {
  if (running) return
  running = true
  try {
    // Bound each poll cycle so inbox fan-out cannot monopolise the API process.
    for (let index = 0; index < 10; index += 1) {
      const processed = await processOne()
      if (!processed) break
    }
  } catch (error) {
    console.error('Notification outbox worker error:', error.message || error)
  } finally {
    running = false
  }
}

function startNotificationOutboxWorker() {
  if (timer) return
  timer = setInterval(tick, POLL_INTERVAL_MS)
  timer.unref?.()
  tick()
  console.log('Notification outbox worker started')
}

module.exports = { startNotificationOutboxWorker, processOne, getRetryDelayMs }
