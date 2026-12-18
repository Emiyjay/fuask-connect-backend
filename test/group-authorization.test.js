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

const {
  hasCurrentInstitutionalGroupPrivilege,
  canManageGroup
} = require('../utils/groupAuthorization')

test('institutional group privileges require a matching current account role and scope', () => {
  const department = { type: 'department', deptCode: 'CSE' }
  const staleHodMembership = { role: 'admin' }

  assert.equal(hasCurrentInstitutionalGroupPrivilege(
    { role: 'hod', deptCode: 'CSE' }, department, staleHodMembership
  ), true)
  assert.equal(hasCurrentInstitutionalGroupPrivilege(
    { role: 'student', deptCode: 'CSE' }, department, staleHodMembership
  ), false)
  assert.equal(hasCurrentInstitutionalGroupPrivilege(
    { role: 'hod', deptCode: 'SE' }, department, staleHodMembership
  ), false)
  assert.equal(hasCurrentInstitutionalGroupPrivilege(
    { role: 'hod', deptCode: 'CSE', roles: ['student'] }, department, staleHodMembership
  ), true)
})

test('faculty oversight, school administration and SUG administration are role-bound', () => {
  assert.equal(hasCurrentInstitutionalGroupPrivilege(
    { role: 'dean', facultyCode: 'CPC' },
    { type: 'faculty', facultyCode: 'CPC' },
    { role: 'oversight' }
  ), true)
  assert.equal(hasCurrentInstitutionalGroupPrivilege(
    { role: 'dean', facultyCode: 'MED' },
    { type: 'faculty', facultyCode: 'CPC' },
    { role: 'oversight' }
  ), false)
  assert.equal(hasCurrentInstitutionalGroupPrivilege(
    { role: 'dpr' }, { type: 'school' }, { role: 'admin' }
  ), true)
  assert.equal(hasCurrentInstitutionalGroupPrivilege(
    { role: 'student' }, { type: 'school' }, { role: 'admin' }
  ), false)
  assert.equal(hasCurrentInstitutionalGroupPrivilege(
    { role: 'sug' }, { type: 'sug' }, { role: 'admin' }
  ), true)
})

test('institutional group moderator access cannot be granted by stale membership alone', () => {
  assert.equal(canManageGroup(
    { role: 'student' },
    { type: 'department', deptCode: 'CSE' },
    { role: 'admin' }
  ), false)
  assert.equal(canManageGroup(
    { role: 'student' },
    { type: 'study' },
    { role: 'admin' }
  ), true)
})
