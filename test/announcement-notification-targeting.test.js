const test = require('node:test')
const assert = require('node:assert/strict')
const { getAnnouncementRecipientFilter } = require('../utils/announcementNotifications')

test('university-wide announcement targets active students only', () => {
  assert.deepEqual(getAnnouncementRecipientFilter({ audience: 'all' }), {
    role: 'student',
    accountStatus: 'active'
  })
})

test('faculty announcement is scoped to its faculty', () => {
  assert.deepEqual(getAnnouncementRecipientFilter({
    audience: 'faculty',
    facultyCode: 'FC'
  }), {
    role: 'student',
    accountStatus: 'active',
    facultyCode: 'FC'
  })
})

test('department announcement is scoped to its department', () => {
  assert.deepEqual(getAnnouncementRecipientFilter({
    audience: 'department',
    deptCode: 'CYB'
  }), {
    role: 'student',
    accountStatus: 'active',
    deptCode: 'CYB'
  })
})

test('level announcement resolves the target cohort enrollment year', () => {
  const filter = getAnnouncementRecipientFilter({
    audience: 'level',
    deptCode: 'CYB',
    level: '100L'
  })
  assert.equal(filter.role, 'student')
  assert.equal(filter.accountStatus, 'active')
  assert.equal(filter.deptCode, 'CYB')
  assert.equal(typeof filter.enrollmentYear, 'number')
})

test('unknown audience is rejected rather than broadening delivery', () => {
  assert.throws(
    () => getAnnouncementRecipientFilter({ audience: 'unknown' }),
    /Unsupported announcement audience/
  )
})
