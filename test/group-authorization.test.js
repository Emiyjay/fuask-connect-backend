const test = require('node:test')
const assert = require('node:assert/strict')
const { canGenerateAssignmentGroups } = require('../utils/groupAuthorization')

const courseGroup = { type: 'course', courseCode: 'CYB201' }

test('only a super-admin can generate assignment groups from a course group', () => {
  assert.equal(canGenerateAssignmentGroups({ role: 'super_admin' }, courseGroup, 'CYB201'), true)
  assert.equal(canGenerateAssignmentGroups({ role: 'student', roles: ['student', 'super_admin'] }, courseGroup, 'cyb201'), true)
  assert.equal(canGenerateAssignmentGroups({ role: 'lecturer' }, courseGroup, 'CYB201'), false)
  assert.equal(canGenerateAssignmentGroups({ role: 'hod' }, courseGroup, 'CYB201'), false)
})

test('assignment generation rejects non-course and mismatched source groups', () => {
  assert.equal(canGenerateAssignmentGroups({ role: 'super_admin' }, { type: 'cohort', courseCode: 'CYB201' }, 'CYB201'), false)
  assert.equal(canGenerateAssignmentGroups({ role: 'super_admin' }, courseGroup, 'SEN201'), false)
  assert.equal(canGenerateAssignmentGroups({ role: 'super_admin' }, null, 'CYB201'), false)
  assert.equal(canGenerateAssignmentGroups(null, courseGroup, 'CYB201'), false)
})
