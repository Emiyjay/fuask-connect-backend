const test = require('node:test')
const assert = require('node:assert/strict')
const { buildHodTimetableScope, buildHodTimetableRecord } = require('../utils/timetableScope')

test('HOD timetable scope is derived from the authenticated department assignment', () => {
  assert.deepEqual(
    buildHodTimetableScope({ role: 'hod', deptCode: 'CSE', facultyCode: 'CPC' }),
    { deptCode: 'CSE', facultyCode: 'CPC' }
  )
})

test('HOD scope rejects missing, invalid or mismatched department/faculty assignments', () => {
  assert.equal(buildHodTimetableScope({ role: 'hod', deptCode: 'CSE' }), null)
  assert.equal(buildHodTimetableScope({ role: 'hod', deptCode: 'CSE', facultyCode: 'MED' }), null)
  assert.equal(buildHodTimetableScope({ role: 'student', deptCode: 'CSE', facultyCode: 'CPC' }), null)
})

test('client-supplied scope fields cannot override the authenticated HOD record scope', () => {
  const record = buildHodTimetableRecord(
    { role: 'hod', deptCode: 'CSE', facultyCode: 'CPC' },
    { deptCode: 'MBBS', facultyCode: 'MED', courseCode: 'CYB201', level: '200L' }
  )
  assert.deepEqual(record, { courseCode: 'CYB201', level: '200L', deptCode: 'CSE', facultyCode: 'CPC' })
  assert.throws(() => buildHodTimetableRecord({ role: 'hod', deptCode: 'CSE', facultyCode: 'MED' }, { courseCode: 'CYB201' }))
})
