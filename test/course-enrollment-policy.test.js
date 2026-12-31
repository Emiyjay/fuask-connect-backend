const test = require('node:test')
const assert = require('node:assert/strict')
const { validateCourseEnrollmentCode, courseEnrollmentMembershipRole } = require('../utils/courseEnrollmentPolicy')

test('course codes are normalized before lookup', () => {
  assert.equal(validateCourseEnrollmentCode(' cyb-207 '), 'CYB-207')
})

test('course codes reject non-string, malformed, and oversized input', () => {
  for (const value of [null, undefined, 123, {}, '', 'AB', 'CYB 207', 'A'.repeat(33)]) {
    assert.equal(validateCourseEnrollmentCode(value), null)
  }
})

test('joining by course code never grants elevated staff membership', () => {
  for (const role of ['student', 'lecturer', 'hod', 'dean', 'sug', 'super_admin']) {
    assert.equal(courseEnrollmentMembershipRole({ role }), 'member')
  }
})
