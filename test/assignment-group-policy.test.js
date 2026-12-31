const test = require('node:test')
const assert = require('node:assert/strict')
const {
  ASSIGNMENT_GROUP_LIMIT,
  validateAssignmentRequest,
  canManageAssignmentSource,
  normalizeCourseCode
} = require('../utils/assignmentGroupPolicy')

test('assignment request rejects invalid modes, non-integers, and unsafe values', () => {
  const base = { courseCode: 'CYB201', sourceGroupId: '507f1f77bcf86cd799439011', mode: 'count', value: 4 }
  assert.equal(validateAssignmentRequest(base), null)
  assert.match(validateAssignmentRequest({ ...base, mode: 'random' }), /mode/)
  assert.match(validateAssignmentRequest({ ...base, value: 0 }), /positive whole number/)
  assert.match(validateAssignmentRequest({ ...base, value: 1.5 }), /positive whole number/)
  assert.match(validateAssignmentRequest({ ...base, value: 501 }), /positive whole number/)
})

test('only course source groups can be used', () => {
  const actor = { role: 'lecturer', deptCode: 'CYB', facultyCode: 'COMP' }
  const membership = { role: 'admin' }
  assert.equal(canManageAssignmentSource(actor, { type: 'study' }, membership), false)
  assert.equal(canManageAssignmentSource(actor, { type: 'course' }, membership), true)
})

test('staff must hold admin membership and match any stored academic scope', () => {
  const actor = { role: 'lecturer', deptCode: 'CYB', facultyCode: 'COMP' }
  const group = { type: 'course', deptCode: 'CYB', facultyCode: 'COMP' }
  assert.equal(canManageAssignmentSource(actor, group, { role: 'member' }), false)
  assert.equal(canManageAssignmentSource(actor, { ...group, deptCode: 'SEN' }, { role: 'admin' }), false)
  assert.equal(canManageAssignmentSource(actor, group, { role: 'admin' }), true)
  assert.equal(canManageAssignmentSource({ role: 'student' }, group, { role: 'admin' }), false)
})

test('super admin can manage course source groups without membership', () => {
  assert.equal(canManageAssignmentSource({ role: 'super_admin' }, { type: 'course' }, null), true)
})

test('course code normalization is consistent', () => {
  assert.equal(normalizeCourseCode(' cyb201 '), 'CYB201')
  assert.equal(ASSIGNMENT_GROUP_LIMIT, 100)
})
