const User = require('../models/User')
const Notification = require('../models/Notification')
const { getEnrollmentYearForLevel } = require('./academicSession')

/**
 * Persist an academic event for active students in the affected department/level.
 * eventKey is stable for a particular saved version, so retries cannot create
 * duplicate inbox items for the same event and recipient.
 */
function getLevelRecipientFilter(deptCode, level) {
  const enrollmentYear = getEnrollmentYearForLevel(level)
  if (!deptCode || !enrollmentYear) return null
  return { deptCode, enrollmentYear, role: 'student', accountStatus: 'active' }
}

async function createLevelNotifications({
  deptCode, level, category, title, body, sourceType, sourceId,
  eventVersion, priority = 'important', actionPath = '/timetable'
}) {
  const recipientFilter = getLevelRecipientFilter(deptCode, level)
  if (!recipientFilter || !sourceId || !eventVersion) {
    throw new Error('Academic notification targeting data is incomplete')
  }

  const recipients = await User.find(recipientFilter).select('_id').lean()

  if (!recipients.length) return 0

  const eventKey = [sourceType, sourceId.toString(), eventVersion].join(':')
  const records = recipients.map(({ _id }) => ({
    recipient: _id,
    category,
    priority,
    title: title.slice(0, 120),
    body: body.slice(0, 500),
    actionPath,
    sourceType,
    sourceId,
    eventKey
  }))

  let inserted = 0
  for (let index = 0; index < records.length; index += 500) {
    try {
      const result = await Notification.insertMany(records.slice(index, index + 500), { ordered: false })
      inserted += result.length
    } catch (error) {
      // Ordered:false can insert valid records and report duplicate-key rows.
      inserted += error.insertedDocs?.length || 0
      const writeErrors = error.writeErrors || error.result?.getWriteErrors?.() || []
      const duplicateOnly = error.code === 11000 && (!writeErrors.length || writeErrors.every(item => item.code === 11000))
      if (!duplicateOnly) throw error
    }
  }
  return inserted
}

module.exports = { createLevelNotifications, getLevelRecipientFilter }
