const Group = require('../models/Group')
const GroupMembership = require('../models/GroupMembership')
const { getFacultyByCode } = require('./validateMatric')

async function findOrCreateGroup(filter, groupData) {
  let group = await Group.findOne(filter)
  if (!group) {
    group = await Group.create(groupData)
  }
  return group
}

async function joinGroup(userId, groupId, role = 'member') {
  const exists = await GroupMembership.findOne({ userId, groupId })
  if (exists) {
    // System-managed membership roles must match the user's current institutional role.
    // This intentionally supports both elevation and demotion.
    if (exists.role !== role) {
      exists.role = role
      await exists.save()
    }
    return exists
  }
  return GroupMembership.create({ userId, groupId, role })
}

// Clear stale privileges only in institution-managed groups. Personal clubs,
// study groups, courses, and assignment groups are deliberately untouched.
async function resetManagedGroupPrivileges(userId) {
  const managedGroups = await Group.find({
    type: { $in: ['school', 'faculty', 'department', 'sug'] }
  })

  if (!managedGroups.length) return

  await GroupMembership.updateMany(
    {
      userId,
      groupId: { $in: managedGroups.map(group => group._id) },
      role: { $in: ['admin', 'oversight'] }
    },
    { $set: { role: 'member' } }
  )
}

async function findOrCreateFacultyGroup(user, schoolGroup) {
  const canonicalFaculty = getFacultyByCode(user.facultyCode)
  const facultyName = canonicalFaculty ? canonicalFaculty.faculty : user.faculty

  const facultyGroup = await findOrCreateGroup(
    { type: 'faculty', facultyCode: user.facultyCode },
    { type: 'faculty', facultyCode: user.facultyCode, name: facultyName, parentGroupId: schoolGroup._id }
  )

  // Existing groups may predate the canonical faculty-name mapping.
  // Update only the name; preserve the group ID, memberships, posts, and hierarchy.
  if (facultyName && facultyGroup.name !== facultyName) {
    facultyGroup.name = facultyName
    await facultyGroup.save()
  }

  return facultyGroup
}

async function syncStudentGroups(user) {
  const schoolGroup = await findOrCreateGroup(
    { type: 'school' },
    { type: 'school', name: 'FUASK Campus-Wide' }
  )
  await joinGroup(user._id, schoolGroup._id, 'member')

  const facultyGroup = await findOrCreateFacultyGroup(user, schoolGroup)
  await joinGroup(user._id, facultyGroup._id, 'member')

  const deptGroup = await findOrCreateGroup(
    { type: 'department', deptCode: user.deptCode },
    { type: 'department', deptCode: user.deptCode, facultyCode: user.facultyCode, name: user.department, parentGroupId: facultyGroup._id }
  )
  await joinGroup(user._id, deptGroup._id, 'member')

  const cohortGroup = await findOrCreateGroup(
    { type: 'cohort', deptCode: user.deptCode, enrollmentYear: user.enrollmentYear },
    {
      type: 'cohort',
      deptCode: user.deptCode,
      facultyCode: user.facultyCode,
      enrollmentYear: user.enrollmentYear,
      name: `${user.department} ${user.enrollmentYear} Set`,
      parentGroupId: deptGroup._id
    }
  )
  await joinGroup(user._id, cohortGroup._id, 'member')

  return { schoolGroup, facultyGroup, deptGroup, cohortGroup }
}

async function syncStaffGroups(user) {
  // Reconcile previous institutional grants before applying the current role's
  // narrowly scoped memberships. This prevents stale HOD, Dean, SUG, DPR,
  // or super-admin group privileges surviving a role change.
  await resetManagedGroupPrivileges(user._id)

  const schoolGroup = await findOrCreateGroup(
    { type: 'school' },
    { type: 'school', name: 'FUASK Campus-Wide' }
  )
  const isSuperAdmin = user.role === 'super_admin' || (Array.isArray(user.roles) && user.roles.includes('super_admin'))
  const isDpr = user.role === 'dpr' || (Array.isArray(user.roles) && user.roles.includes('dpr'))
  const schoolRole = isDpr || isSuperAdmin ? 'admin' : 'member'
  await joinGroup(user._id, schoolGroup._id, schoolRole)

  if (isDpr || isSuperAdmin) {
    return
  }
  if (user.role === 'sug') {
    const sugGroup = await findOrCreateGroup(
      { type: 'sug' },
      { type: 'sug', name: 'FUASK SUG', parentGroupId: schoolGroup._id }
    )
    await joinGroup(user._id, sugGroup._id, 'admin')
    return
  }

  if (['dean', 'hod', 'lecturer'].includes(user.role)) {
    const facultyGroup = await findOrCreateFacultyGroup(user, schoolGroup)
    await joinGroup(user._id, facultyGroup._id, user.role === 'dean' ? 'oversight' : 'member')

    if (user.role === 'hod' || user.role === 'lecturer') {
      const deptGroup = await findOrCreateGroup(
        { type: 'department', deptCode: user.deptCode },
        { type: 'department', deptCode: user.deptCode, facultyCode: user.facultyCode, name: user.department, parentGroupId: facultyGroup._id }
      )
      await joinGroup(user._id, deptGroup._id, user.role === 'hod' ? 'admin' : 'member')
    }
  }
}

module.exports = { syncStudentGroups, syncStaffGroups, findOrCreateGroup, joinGroup, resetManagedGroupPrivileges }
