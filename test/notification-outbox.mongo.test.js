const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')

const User = require('../models/User')
const Notification = require('../models/Notification')
const NotificationOutbox = require('../models/NotificationOutbox')
const { enqueueNotification } = require('../utils/notificationOutbox')
const { createNotificationOutboxWorker } = require('../utils/notificationOutboxWorker')
const { createLevelNotifications } = require('../utils/academicNotifications')
const { getEnrollmentYearForLevel } = require('../utils/academicSession')

const uri = process.env.MONGODB_TEST_URI

test('MongoDB persists, fans out and deduplicates an academic outbox event', {
  skip: !uri && 'MONGODB_TEST_URI is not configured'
}, async () => {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 })
  const sourceId = new mongoose.Types.ObjectId()
  const eventVersion = '2026-12-26T12:00:00.000Z'
  const eventKey = ['Timetable', sourceId.toString(), eventVersion].join(':')
  try {
    await Promise.all([
      User.syncIndexes(),
      Notification.syncIndexes(),
      NotificationOutbox.syncIndexes()
    ])
    await Promise.all([
      User.deleteMany({ email: /@notification-test\.invalid$/ }),
      Notification.deleteMany({ eventKey }),
      NotificationOutbox.deleteMany({ eventKey })
    ])

    const enrollmentYear = getEnrollmentYearForLevel('200L')
    assert.ok(enrollmentYear, '200L must map to a supported enrollment year')

    const students = await User.create([
      {
        matricNumber: 'FUAS/TEST/CYB/26/0001',
        email: 'cohort-member@notification-test.invalid',
        passwordHash: 'not-a-real-password-hash',
        displayName: 'Cohort Member',
        department: 'Cyber Security',
        faculty: 'Faculty of Computing',
        facultyCode: 'CPC',
        deptCode: 'CYB',
        enrollmentYear,
        role: 'student',
        accountStatus: 'active'
      },
      {
        matricNumber: 'FUAS/TEST/IT/26/0002',
        email: 'other-department@notification-test.invalid',
        passwordHash: 'not-a-real-password-hash',
        displayName: 'Other Department',
        department: 'Information Technology',
        faculty: 'Faculty of Computing',
        facultyCode: 'CPC',
        deptCode: 'IT',
        enrollmentYear,
        role: 'student',
        accountStatus: 'active'
      },
      {
        matricNumber: 'FUAS/TEST/CYB/26/0003',
        email: 'suspended-member@notification-test.invalid',
        passwordHash: 'not-a-real-password-hash',
        displayName: 'Suspended Member',
        department: 'Cyber Security',
        faculty: 'Faculty of Computing',
        facultyCode: 'CPC',
        deptCode: 'CYB',
        enrollmentYear,
        role: 'student',
        accountStatus: 'suspended'
      }
    ])

    const payload = {
      deptCode: 'CYB',
      level: '200L',
      category: 'timetable',
      title: 'Timetable updated',
      body: 'A class has changed.',
      sourceType: 'Timetable',
      sourceId,
      eventVersion
    }
    await enqueueNotification({ eventKey, type: 'academic', payload })
    await enqueueNotification({ eventKey, type: 'academic', payload })
    assert.equal(await NotificationOutbox.countDocuments({ eventKey }), 1)

    const worker = createNotificationOutboxWorker({
      deliverJob: job => createLevelNotifications(job.payload),
      logger: { error: (...args) => { throw new Error(args.join(' ')) } }
    })
    assert.equal(await worker.processOne(), true)

    const notifications = await Notification.find({ eventKey }).lean()
    assert.equal(notifications.length, 1)
    assert.equal(notifications[0].recipient.toString(), students[0]._id.toString())
    assert.equal(await NotificationOutbox.countDocuments({ eventKey, status: 'completed' }), 1)

    // Re-delivery after a worker crash must not create another inbox row.
    await createLevelNotifications(payload)
    assert.equal(await Notification.countDocuments({ eventKey }), 1)
  } finally {
    await Promise.all([
      User.deleteMany({ email: /@notification-test\.invalid$/ }),
      Notification.deleteMany({ eventKey }),
      NotificationOutbox.deleteMany({ eventKey })
    ])
    await mongoose.disconnect()
  }
})
