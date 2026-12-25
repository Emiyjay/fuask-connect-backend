const test = require('node:test')
const assert = require('node:assert/strict')
const { buildHodTimetableScope, buildHodTimetableRecord } = require('../utils/timetableScope')

test('HOD timetable records always use the authenticated HOD scope', () => {
  const user = { deptCode: 'CSE', facultyCode: 'CPC' }
  const record = buildHodTimetableRecord(user, {
    deptCode: 'MBBS',
    facultyCode: 'MED',
    courseCode: 'CYB201'
  })

  assert.equal(record.deptCode, 'CSE')
  assert.equal(record.facultyCode, 'CPC')
  assert.equal(record.courseCode, 'CYB201')
})

test('HOD scope fields are derived only from the authenticated account', () => {
  assert.deepEqual(
    buildHodTimetableScope({ deptCode: 'CSE', facultyCode: 'CPC' }),
    { deptCode: 'CSE', facultyCode: 'CPC' }
  )
})
