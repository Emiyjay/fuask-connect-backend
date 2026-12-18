const TimetableScheduleLock = require('../models/TimetableScheduleLock')

function scheduleLockScope({ deptCode, level, dayOfWeek }) {
  if (![deptCode, level, dayOfWeek].every(value => typeof value === 'string' && value.trim())) {
    throw new TypeError('A complete timetable schedule scope is required')
  }
  return { deptCode, level, dayOfWeek }
}

async function ensureScheduleLock(scope) {
  const normalized = scheduleLockScope(scope)
  try {
    await TimetableScheduleLock.updateOne(normalized, { $setOnInsert: normalized }, { upsert: true })
  } catch (error) {
    // A concurrent first-time upsert may win the unique scope index.
    if (error.code !== 11000) throw error
    await TimetableScheduleLock.updateOne(normalized, { $setOnInsert: normalized }, { upsert: false })
  }
}

async function acquireScheduleLock(session, scope) {
  const normalized = scheduleLockScope(scope)
  const result = await TimetableScheduleLock.updateOne(
    normalized,
    { $inc: { revision: 1 } },
    { session, upsert: false }
  )
  if (result.matchedCount !== 1) {
    const error = new Error('Timetable schedule lock is unavailable; retry the operation')
    error.status = 503
    throw error
  }
}

module.exports = { scheduleLockScope, ensureScheduleLock, acquireScheduleLock }
