const VenueExamLock = require('../models/VenueExamLock')

function venueExamLockScope({ venue, examDay }) {
  if (typeof venue !== 'string' || !venue.trim() ||
      !(examDay instanceof Date) || Number.isNaN(examDay.getTime())) {
    throw new TypeError('A valid venue and exam date are required')
  }
  return { venueKey: venue.trim().toLocaleLowerCase('en-US'), examDay }
}

async function ensureVenueExamLock(scope) {
  const normalized = venueExamLockScope(scope)
  try {
    await VenueExamLock.updateOne(normalized, { $setOnInsert: normalized }, { upsert: true })
  } catch (error) {
    if (error.code !== 11000) throw error
    await VenueExamLock.updateOne(normalized, { $setOnInsert: normalized }, { upsert: false })
  }
}

async function acquireVenueExamLock(session, scope) {
  const normalized = venueExamLockScope(scope)
  const result = await VenueExamLock.updateOne(
    normalized,
    { $inc: { revision: 1 } },
    { session, upsert: false }
  )
  if (result.matchedCount !== 1) {
    const error = new Error('Exam venue lock is unavailable; retry the operation')
    error.status = 503
    throw error
  }
}

module.exports = { venueExamLockScope, ensureVenueExamLock, acquireVenueExamLock }
