const test = require('node:test')
const assert = require('node:assert/strict')
const { enqueueAcademicNotification } = require('../utils/academicNotificationEvents')
const { getAnnouncementRecipientFilter } = require('../utils/announcementNotifications')

class TimetableRecord {
  static modelName = 'Timetable'
  constructor() {
    this._id = '507f1f77bcf86cd799439011'
    this.deptCode = 'CSE'
    this.level = '200L'
    this.createdAt = new Date('2026-12-26T10:00:00.000Z')
  }
}

class ExamRecord extends TimetableRecord {
  static modelName = 'ExamSchedule'
}

test('academic notification helper creates a stable outbox event for timetable records', async () => {
  let queued
  const source = new TimetableRecord()
  const key = await enqueueAcademicNotification({
    source,
    category: 'timetable',
    title: 'Timetable updated',
    body: 'CSC201 added',
    enqueue: async event => { queued = event }
  })

  assert.equal(key, 'Timetable:507f1f77bcf86cd799439011:2026-12-26T10:00:00.000Z')
  assert.equal(queued.type, 'academic')
  assert.equal(queued.eventKey, key)
  assert.deepEqual(queued.payload, {
    deptCode: 'CSE',
    level: '200L',
    category: 'timetable',
    title: 'Timetable updated',
    body: 'CSC201 added',
    sourceType: 'Timetable',
    sourceId: '507f1f77bcf86cd799439011',
    eventVersion: '2026-12-26T10:00:00.000Z',
    priority: 'important',
    actionPath: '/timetable'
  })
})

test('academic notification helper supports exam records as a distinct source type', async () => {
  let queued
  await enqueueAcademicNotification({
    source: new ExamRecord(),
    category: 'exam',
    title: 'Exam scheduled',
    body: 'CSC201 exam',
    enqueue: async event => { queued = event }
  })
  assert.equal(queued.payload.sourceType, 'ExamSchedule')
  assert.equal(queued.payload.category, 'exam')
})

test('academic notification helper rejects incomplete source records without queueing', async () => {
  let called = false
  await assert.rejects(
    enqueueAcademicNotification({
      source: { _id: 'abc', deptCode: 'CSE', level: '200L' },
      category: 'timetable',
      title: 'Timetable updated',
      body: 'CSC201 added',
      enqueue: async () => { called = true }
    }),
    /source is incomplete/
  )
  assert.equal(called, false)
})

test('level announcement targeting maps supported levels to an enrollment year', () => {
  const filter = getAnnouncementRecipientFilter({ audience: 'level', deptCode: 'CSE', level: '200L' })
  assert.equal(filter.deptCode, 'CSE')
  assert.equal(filter.enrollmentYear, 2025)
  assert.equal(filter.role, 'student')
  assert.equal(filter.accountStatus, 'active')
})

test('level announcement targeting rejects malformed and unsupported levels', () => {
  assert.throws(
    () => getAnnouncementRecipientFilter({ audience: 'level', deptCode: 'CSE', level: '200Ljunk' }),
    /Unsupported announcement level/
  )
})

test('academic notification helper accepts a distinct version for deletion events', async () => {
  let queued
  await enqueueAcademicNotification({
    source: new TimetableRecord(),
    category: 'timetable',
    title: 'Timetable change',
    body: 'CSC201 removed',
    eventVersion: 'deleted:2026-12-26T11:00:00.000Z',
    enqueue: async event => { queued = event }
  })
  assert.equal(queued.eventKey, 'Timetable:507f1f77bcf86cd799439011:deleted:2026-12-26T11:00:00.000Z')
})
