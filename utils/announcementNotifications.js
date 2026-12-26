const User = require('../models/User')
const Notification = require('../models/Notification')

function getAnnouncementRecipientFilter(announcement) {
  if (!['all', 'faculty', 'department', 'level'].includes(announcement.audience)) {
    throw new Error('Unsupported announcement audience')
  }
  const filter = { role: 'student', accountStatus: 'active' }
  if (announcement.audience === 'faculty') filter.facultyCode = announcement.facultyCode
  if (announcement.audience === 'department') filter.deptCode = announcement.deptCode
  if (announcement.audience === 'level') {
    filter.deptCode = announcement.deptCode
    const enrollmentYear = require('./academicSession').getEnrollmentYearForLevel(announcement.level)
    if (!enrollmentYear) throw new Error('Unsupported announcement level')
    filter.enrollmentYear = enrollmentYear
  }
  return filter
}

async function createAnnouncementNotifications(announcement) {
  const recipientFilter = getAnnouncementRecipientFilter(announcement)
  const recipients = await User.find(recipientFilter).select('_id').lean()
  if (!recipients.length) return 0

  const eventKey = ['Announcement', announcement._id.toString(), announcement.createdAt.toISOString()].join(':')
  const records = recipients.map(({ _id }) => ({
    recipient: _id,
    category: 'announcement',
    priority: 'important',
    title: announcement.title,
    body: announcement.body.slice(0, 500),
    actionPath: '/announcements',
    sourceType: 'Announcement',
    sourceId: announcement._id,
    eventKey,
    expiresAt: announcement.expiresAt || null
  }))

  let inserted = 0
  for (let index = 0; index < records.length; index += 500) {
    const batch = records.slice(index, index + 500)
    try {
      const result = await Notification.insertMany(batch, { ordered: false })
      inserted += result.length
    } catch (error) {
      inserted += error.insertedDocs?.length || 0
      const writeErrors = error.writeErrors || error.result?.getWriteErrors?.() || []
      const duplicateOnly = error.code === 11000 && (!writeErrors.length || writeErrors.every(item => item.code === 11000))
      if (!duplicateOnly) throw error
    }
  }
  return inserted
}

module.exports = { createAnnouncementNotifications, getAnnouncementRecipientFilter }
