const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')

const User = require('../models/User')
const Notification = require('../models/Notification')
const NotificationOutbox = require('../models/NotificationOutbox')
const { enqueueNotification } = require('../utils/notificationOutbox')
const { createNotificationOutboxWorker } = require('../utils/notificationOutboxWorker')
const { createLevelNotifications } = require('../utils/academicNotifications')
const { createAnnouncementNotifications } = require('../utils/announcementNotifications')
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


test('MongoDB worker retries failed delivery and recovers stale processing locks', {
  skip: !uri && 'MONGODB_TEST_URI is not configured'
}, async () => {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 })
  const retryKey = 'integration-retry:' + new mongoose.Types.ObjectId().toString()
  const staleKey = 'integration-stale:' + new mongoose.Types.ObjectId().toString()
  const exhaustedStaleKey = 'integration-stale-exhausted:' + new mongoose.Types.ObjectId().toString()
  const fixedNow = new Date()
  const clock = () => new Date(fixedNow)
  try {
    await NotificationOutbox.syncIndexes()
    await NotificationOutbox.create({
      eventKey: retryKey,
      type: 'academic',
      payload: { test: true },
      status: 'pending',
      attempts: 0,
      maxAttempts: 3,
      nextAttemptAt: new Date(fixedNow.getTime() - 60_000)
    })

    let attempts = 0
    const retryWorker = createNotificationOutboxWorker({
      clock,
      deliverJob: async () => {
        attempts += 1
        if (attempts === 1) throw new Error('temporary integration failure')
      },
      logger: { error: () => {} }
    })

    assert.equal(await retryWorker.processOne(), true)
    let retryJob = await NotificationOutbox.findOne({ eventKey: retryKey }).lean()
    assert.equal(retryJob.status, 'pending')
    assert.equal(retryJob.attempts, 1)
    assert.equal(retryJob.lastError, 'temporary integration failure')
    assert.equal(retryJob.nextAttemptAt.getTime(), fixedNow.getTime() + 5000)

    await NotificationOutbox.updateOne(
      { eventKey: retryKey },
      { $set: { nextAttemptAt: new Date(fixedNow.getTime() - 60_000) } }
    )
    assert.equal(await retryWorker.processOne(), true)
    retryJob = await NotificationOutbox.findOne({ eventKey: retryKey }).lean()
    assert.equal(retryJob.status, 'completed')
    assert.equal(retryJob.attempts, 2)

    await NotificationOutbox.create({
      eventKey: staleKey,
      type: 'academic',
      payload: { test: true },
      status: 'processing',
      attempts: 1,
      maxAttempts: 3,
      lockedAt: new Date(fixedNow.getTime() - 3 * 60_000),
      nextAttemptAt: new Date(fixedNow.getTime() - 3 * 60_000)
    })
    const staleWorker = createNotificationOutboxWorker({
      clock,
      deliverJob: async () => {},
      logger: { error: () => {} }
    })
    assert.equal(await staleWorker.processOne(), true)
    const recovered = await NotificationOutbox.findOne({ eventKey: staleKey }).lean()
    assert.equal(recovered.status, 'completed')
    assert.equal(recovered.attempts, 2)
    assert.equal(recovered.lockedAt, null)

    await NotificationOutbox.create({
      eventKey: exhaustedStaleKey,
      type: 'academic',
      payload: { test: true },
      status: 'processing',
      attempts: 3,
      maxAttempts: 3,
      lockedAt: new Date(fixedNow.getTime() - 3 * 60_000),
      nextAttemptAt: new Date(fixedNow.getTime() - 3 * 60_000)
    })
    let exhaustedDeliveries = 0
    const exhaustedWorker = createNotificationOutboxWorker({
      clock,
      deliverJob: async () => { exhaustedDeliveries += 1 },
      logger: { error: () => {} }
    })
    assert.equal(await exhaustedWorker.processOne(), false)
    const exhausted = await NotificationOutbox.findOne({ eventKey: exhaustedStaleKey }).lean()
    assert.equal(exhausted.status, 'failed')
    assert.equal(exhausted.attempts, 3)
    assert.equal(exhausted.lockedAt, null)
    assert.equal(exhaustedDeliveries, 0)
  } finally {
    await NotificationOutbox.deleteMany({ eventKey: { $in: [retryKey, staleKey, exhaustedStaleKey] } })
    await mongoose.disconnect()
  }
})

test('MongoDB atomic claims prevent two workers from delivering the same pending event concurrently', {
  skip: !uri && 'MONGODB_TEST_URI is not configured'
}, async () => {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 })
  const eventKey = 'integration-concurrency:' + new mongoose.Types.ObjectId().toString()
  try {
    await NotificationOutbox.syncIndexes()
    await NotificationOutbox.create({
      eventKey,
      type: 'academic',
      payload: { test: true },
      status: 'pending',
      attempts: 0,
      maxAttempts: 3,
      nextAttemptAt: new Date('2026-12-26T11:00:00.000Z')
    })

    let deliveries = 0
    let releaseDelivery
    const deliveryGate = new Promise(resolve => { releaseDelivery = resolve })
    const deliverJob = async () => {
      deliveries += 1
      await deliveryGate
    }
    const logger = { error: () => {} }
    const workerA = createNotificationOutboxWorker({ deliverJob, logger })
    const workerB = createNotificationOutboxWorker({ deliverJob, logger })

    const first = workerA.processOne()
    const second = workerB.processOne()
    await new Promise(resolve => setTimeout(resolve, 50))
    releaseDelivery()
    const results = await Promise.all([first, second])

    assert.deepEqual(results.sort(), [false, true])
    assert.equal(deliveries, 1)
    const completed = await NotificationOutbox.findOne({ eventKey }).lean()
    assert.equal(completed.status, 'completed')
    assert.equal(completed.attempts, 1)
  } finally {
    await NotificationOutbox.deleteOne({ eventKey })
    await mongoose.disconnect()
  }
})


test('MongoDB announcement fan-out targets the intended audience and is idempotent', {
  skip: !uri && 'MONGODB_TEST_URI is not configured'
}, async () => {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 })
  const announcementId = new mongoose.Types.ObjectId()
  const createdAt = new Date()
  const eventKey = ['Announcement', announcementId.toString(), createdAt.toISOString()].join(':')
  try {
    await Promise.all([User.syncIndexes(), Notification.syncIndexes()])
    await Promise.all([
      User.deleteMany({ email: /@announcement-test\.invalid$/ }),
      Notification.deleteMany({ eventKey })
    ])

    const students = await User.create([
      {
        matricNumber: 'FUAS/TEST/CYB/26/0101',
        email: 'department-member@announcement-test.invalid',
        passwordHash: 'not-a-real-password-hash',
        displayName: 'Department Member',
        department: 'Cyber Security',
        faculty: 'Faculty of Computing',
        facultyCode: 'CPC',
        deptCode: 'CYB',
        enrollmentYear: getEnrollmentYearForLevel('200L'),
        role: 'student',
        accountStatus: 'active'
      },
      {
        matricNumber: 'FUAS/TEST/CYB/26/0104',
        email: 'second-department-member@announcement-test.invalid',
        passwordHash: 'not-a-real-password-hash',
        displayName: 'Second Department Member',
        department: 'Cyber Security',
        faculty: 'Faculty of Computing',
        facultyCode: 'CPC',
        deptCode: 'CYB',
        enrollmentYear: getEnrollmentYearForLevel('200L'),
        role: 'student',
        accountStatus: 'active'
      },
      {
        matricNumber: 'FUAS/TEST/IT/26/0102',
        email: 'other-department@announcement-test.invalid',
        passwordHash: 'not-a-real-password-hash',
        displayName: 'Other Department',
        department: 'Information Technology',
        faculty: 'Faculty of Computing',
        facultyCode: 'CPC',
        deptCode: 'IT',
        enrollmentYear: getEnrollmentYearForLevel('200L'),
        role: 'student',
        accountStatus: 'active'
      },
      {
        matricNumber: 'FUAS/TEST/CYB/26/0103',
        email: 'suspended@announcement-test.invalid',
        passwordHash: 'not-a-real-password-hash',
        displayName: 'Suspended Student',
        department: 'Cyber Security',
        faculty: 'Faculty of Computing',
        facultyCode: 'CPC',
        deptCode: 'CYB',
        enrollmentYear: getEnrollmentYearForLevel('200L'),
        role: 'student',
        accountStatus: 'suspended'
      }
    ])

    const announcement = {
      _id: announcementId,
      createdAt,
      audience: 'department',
      deptCode: 'CYB',
      title: 'Department notice',
      body: 'A verified department announcement.',
      expiresAt: null
    }

    // Simulate a previous partial delivery: one target already has this event.
    // The next fan-out must tolerate that duplicate while inserting the missing recipient.
    await Notification.create({
      recipient: students[0]._id,
      category: 'announcement',
      priority: 'important',
      title: announcement.title,
      body: announcement.body,
      actionPath: '/announcements',
      sourceType: 'Announcement',
      sourceId: announcementId,
      eventKey
    })

    assert.equal(await createAnnouncementNotifications(announcement), 1)
    assert.equal(await createAnnouncementNotifications(announcement), 0)

    const notifications = await Notification.find({ eventKey }).lean()
    assert.equal(notifications.length, 2)
    assert.deepEqual(
      notifications.map(item => item.recipient.toString()).sort(),
      [students[0]._id.toString(), students[1]._id.toString()].sort()
    )
    assert.ok(notifications.every(item => item.category === 'announcement'))
    assert.ok(notifications.every(item => item.actionPath === '/announcements'))
  } finally {
    await Promise.all([
      User.deleteMany({ email: /@announcement-test\.invalid$/ }),
      Notification.deleteMany({ eventKey })
    ])
    await mongoose.disconnect()
  }
})
