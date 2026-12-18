const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const { randomUUID } = require('node:crypto')
const Announcement = require('../models/Announcement')
const AuditLog = require('../models/AuditLog')
const Business = require('../models/Business')
const Timetable = require('../models/Timetable')
const ExamSchedule = require('../models/ExamSchedule')
const ExamScheduleLock = require('../models/ExamScheduleLock')
const VenueExamLock = require('../models/VenueExamLock')
const { ensureVenueExamLock, acquireVenueExamLock } = require('../utils/venueExamLock')
const { ensureExamScheduleLock, acquireExamScheduleLock } = require('../utils/examScheduleLock')
const { ensureScheduleLock, acquireScheduleLock } = require('../utils/timetableScheduleLock')
const { runAuditedMutation } = require('../utils/runAuditedMutation')

const uri = process.env.MONGODB_TEST_URI

test('audited mutation MongoDB transaction integration', { skip: !uri }, async t => {
  const dbName = `fuask_audit_ci_${randomUUID().replace(/-/g, '')}`
  await mongoose.connect(uri, { dbName, serverSelectionTimeoutMS: 10000 })
  try {
    // Complete model collection and index initialization before opening transactions.
    // This prevents first-use catalog changes from racing the transaction.
    await Promise.all([Announcement.init(), AuditLog.init(), Business.init(), Timetable.init(), ExamSchedule.init(), ExamScheduleLock.init(), VenueExamLock.init()])
    await t.test('announcement and audit record commit together', async () => {
      const actor = new mongoose.Types.ObjectId()
      let created
      try {
        created = await runAuditedMutation(async session => {
        const [announcement] = await Announcement.create([{
          title: 'Integration test announcement',
          body: 'Transaction success case',
          audience: 'all',
          createdBy: actor
        }], { session })
        return {
          result: announcement,
          audit: {
            actor,
            action: 'announcement.created',
            targetType: 'Announcement',
            targetId: announcement._id,
            metadata: { audience: 'all' }
          }
        }
        })
      } catch (error) {
        assert.fail(`Audited announcement transaction failed: ${error.cause?.message || error.message}`)
      }

      assert.ok(await Announcement.findById(created._id))
      assert.equal(await AuditLog.countDocuments({ targetId: created._id, action: 'announcement.created' }), 1)
    })

    await t.test('marketplace business and submission audit commit together', async () => {
      const actor = new mongoose.Types.ObjectId()
      const business = await runAuditedMutation(async session => {
        const [created] = await Business.create([{
          submittedBy: actor,
          name: 'Integration Test Services',
          description: 'Marketplace transaction success case',
          location: 'FUASK campus',
          contactPhone: '08000000000',
          publicId: 'test/business-image',
          resourceType: 'image'
        }], { session })
        return {
          result: created,
          audit: {
            actor,
            action: 'business.submitted',
            targetType: 'Business',
            targetId: created._id,
            metadata: { category: created.category, hasImage: true }
          }
        }
      })

      const persisted = await Business.findById(business._id)
      assert.ok(persisted)
      assert.equal(persisted.publicId, 'test/business-image')
      assert.equal(await AuditLog.countDocuments({ targetId: business._id, action: 'business.submitted' }), 1)
    })

    await t.test('concurrent overlapping class creations serialize on the schedule lock', async () => {
      const scope = { deptCode: 'CYS', level: '200L', dayOfWeek: 'Monday' }
      await ensureScheduleLock(scope)
      const actor = new mongoose.Types.ObjectId()

      async function attemptCreate(courseCode) {
        const session = await mongoose.startSession()
        try {
          let created = false
          await session.withTransaction(async () => {
            await acquireScheduleLock(session, scope)
            const conflict = await Timetable.exists({
              ...scope,
              startTime: { $lt: '10:00' },
              endTime: { $gt: '09:00' }
            }).session(session)
            if (conflict) {
              const error = new Error('overlap')
              error.code = 'SCHEDULE_CONFLICT'
              throw error
            }
            await Timetable.create([{
              ...scope,
              facultyCode: 'FC',
              courseCode,
              courseTitle: 'Concurrency test',
              startTime: '09:00',
              endTime: '10:00',
              venue: 'Test Hall',
              createdBy: actor
            }], { session })
            created = true
          })
          return created
        } finally {
          await session.endSession()
        }
      }

      const outcomes = await Promise.allSettled([
        attemptCreate('LOCK101'),
        attemptCreate('LOCK102')
      ])
      assert.equal(outcomes.filter(item => item.status === 'fulfilled').length, 1)
      assert.equal(outcomes.filter(item => item.status === 'rejected' && item.reason.code === 'SCHEDULE_CONFLICT').length, 1)
      assert.equal(await Timetable.countDocuments({ ...scope, startTime: '09:00', endTime: '10:00' }), 1)
    })

    await t.test('concurrent overlapping exams serialize for the same department, level and date', async () => {
      const examDay = new Date(Date.UTC(2027, 0, 12))
      const scope = { deptCode: 'TESTEXAM', level: '200L', examDay }
      await ensureExamScheduleLock(scope)
      const actor = new mongoose.Types.ObjectId()

      async function attemptExam(courseCode) {
        const session = await mongoose.startSession()
        try {
          await session.withTransaction(async () => {
            await acquireExamScheduleLock(session, scope)
            const nextDay = new Date(examDay.getTime() + 24 * 60 * 60 * 1000)
            const conflict = await ExamSchedule.exists({
              deptCode: scope.deptCode,
              level: scope.level,
              examDate: { $gte: examDay, $lt: nextDay },
              startTime: { $lt: '11:00' },
              endTime: { $gt: '10:00' }
            }).session(session)
            if (conflict) {
              const error = new Error('exam overlap')
              error.code = 'EXAM_SCHEDULE_CONFLICT'
              throw error
            }
            await ExamSchedule.create([{
              deptCode: scope.deptCode,
              facultyCode: 'TEST',
              level: scope.level,
              courseCode,
              courseTitle: 'Exam concurrency test',
              examDate: examDay,
              startTime: '10:00',
              endTime: '11:00',
              venue: 'Test Hall',
              createdBy: actor
            }], { session })
          })
          return true
        } finally {
          await session.endSession()
        }
      }

      const outcomes = await Promise.allSettled([
        attemptExam('EXAM101'),
        attemptExam('EXAM102')
      ])
      assert.equal(outcomes.filter(item => item.status === 'fulfilled').length, 1)
      assert.equal(outcomes.filter(item => item.status === 'rejected' && item.reason.code === 'EXAM_SCHEDULE_CONFLICT').length, 1)
      assert.equal(await ExamSchedule.countDocuments({
        deptCode: scope.deptCode,
        level: scope.level,
        examDate: examDay,
        startTime: '10:00',
        endTime: '11:00'
      }), 1)
    })

    await t.test('concurrent exams cannot reserve the same venue across different levels', async () => {
      const examDay = new Date(Date.UTC(2027, 1, 16))
      const venue = 'Main Examination Hall'
      const venueScope = { venue, examDay }
      await ensureVenueExamLock(venueScope)
      const actor = new mongoose.Types.ObjectId()

      async function reserve(deptCode, level, courseCode) {
        const session = await mongoose.startSession()
        try {
          await session.withTransaction(async () => {
            await acquireVenueExamLock(session, venueScope)
            const nextDay = new Date(examDay.getTime() + 24 * 60 * 60 * 1000)
            const conflict = await ExamSchedule.exists({
              examDate: { $gte: examDay, $lt: nextDay },
              $expr: {
                $eq: [
                  { $toLower: { $trim: { input: '$venue' } } },
                  venue.toLocaleLowerCase('en-US')
                ]
              },
              startTime: { $lt: '12:00' },
              endTime: { $gt: '11:00' }
            }).session(session)
            if (conflict) {
              const error = new Error('venue overlap')
              error.code = 'VENUE_EXAM_CONFLICT'
              throw error
            }
            await ExamSchedule.create([{
              deptCode,
              facultyCode: 'TEST',
              level,
              courseCode,
              courseTitle: 'Venue concurrency test',
              examDate: examDay,
              startTime: '11:00',
              endTime: '12:00',
              venue,
              createdBy: actor
            }], { session })
          })
          return true
        } finally {
          await session.endSession()
        }
      }

      const outcomes = await Promise.allSettled([
        reserve('VENUEDEPTA', '200L', 'VENUE101'),
        reserve('VENUEDEPTB', '300L', 'VENUE201')
      ])
      assert.equal(outcomes.filter(item => item.status === 'fulfilled').length, 1)
      assert.equal(outcomes.filter(item => item.status === 'rejected' && item.reason.code === 'VENUE_EXAM_CONFLICT').length, 1)
      assert.equal(await ExamSchedule.countDocuments({
        examDate: examDay,
        venue: 'Main Examination Hall',
        startTime: '11:00',
        endTime: '12:00'
      }), 1)
    })

    await t.test('invalid audit record rolls back announcement creation', async () => {
      const actor = new mongoose.Types.ObjectId()
      let announcementId
      await assert.rejects(runAuditedMutation(async session => {
        const [announcement] = await Announcement.create([{
          title: 'Must roll back',
          body: 'Audit validation failure',
          audience: 'all',
          createdBy: actor
        }], { session })
        announcementId = announcement._id
        return {
          result: announcement,
          audit: {
            actor: null,
            action: 'announcement.created',
            targetType: 'Announcement',
            targetId: announcement._id
          }
        }
      }))

      assert.equal(await Announcement.countDocuments({ _id: announcementId }), 0)
      assert.equal(await AuditLog.countDocuments({ targetId: announcementId }), 0)
    })
  } finally {
    await mongoose.connection.dropDatabase()
    await mongoose.disconnect()
  }
})
