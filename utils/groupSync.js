const Group = require('../models/Group')
const GroupMembership = require('../models/GroupMembership')
const { getFacultyByCode } = require('./validateMatric')

async function findOrCreateGroup(filter, groupData, session) {
  const query = Group.findOne(filter)
  let group = await (session && typeof query.session === 'function' ? query.session(session) : query)
  if (!group) {
    if (session) {
      group = new Group(groupData)
      await group.save({ session })
    } else {
      group = await Group.create(groupData)
    }
  }
  return group
}

async function joinGroup(userId, groupId, role = 'member', session) {
  const query = GroupMembership.findOne({ userId, groupId })
  const exists = await (session && typeof query.session === 'function' ? query.session(session) : query)
  if (exists) {
    // System-managed membership roles must match the user's current institutional role.
    // This intentionally supports both elevation and demotion.
    if (exists.role !== role) {
      exists.role = role
      await exists.save(session ? { session } : undefined)
    }
    return exists
  }
  if (session) { const membership = new GroupMembership({ userId, groupId, role }); await membership.save({ session }); return membership }
  return GroupMembership.create({ userId, groupId, role })
}

// Clear stale privileges only in institution-managed groups. Personal clubs,
// study groups, courses, and assignment groups are deliberately untouched.
async function resetManagedGroupPrivileges(userId, session) {
  const query = Group.find({
    type: { $in: ['school', 'faculty', 'department', 'sug'] }
  })
  const managedGroups = await (session && typeof query.session === 'function' ? query.session(session) : query)

  if (!managedGroups.length) return

  await GroupMembership.updateMany(
    {
      userId,
      groupId: { $in: managedGroups.map(group => group._id) },
      role: { $in: ['admin', 'oversight'] }
    },
    { $set: { role: 'member' } },
    session ? { session } : {}
  )
}

async function findOrCreateFacultyGroup(user, schoolGroup, session) {
  const canonicalFaculty = getFacultyByCode(user.facultyCode)
  const facultyName = canonicalFaculty ? canonicalFaculty.faculty : user.faculty

  const facultyGroup = await findOrCreateGroup(
    { type: 'faculty', facultyCode: user.facultyCode },
    { type: 'faculty', facultyCode: user.facultyCode, name: facultyName, parentGroupId: schoolGroup._id },
    session
  )

  // Existing groups may predate the canonical faculty-name mapping.
  // Update only the name; preserve the group ID, memberships, posts, and hierarchy.
  if (facultyName && facultyGroup.name !== facultyName) {
    facultyGroup.name = facultyName
    await facultyGroup.save(session ? { session } : undefined)
  }

  return facultyGroup
}

async function syncStudentGroups(user, options = {}) {
  const { session } = options
  const schoolGroup = await findOrCreateGroup(
    { type: 'school' },
    { type: 'school', name: 'FUASK Campus-Wide' },
    session
  )
  await joinGroup(user._id, schoolGroup._id, 'member', session)

  const facultyGroup = await findOrCreateFacultyGroup(user, schoolGroup, session)
  await joinGroup(user._id, facultyGroup._id, 'member', session)

  const deptGroup = await findOrCreateGroup(
    { type: 'department', deptCode: user.deptCode },
    { type: 'department', deptCode: user.deptCode, facultyCode: user.facultyCode, name: user.department, parentGroupId: facultyGroup._id },
    session
  )
  await joinGroup(user._id, deptGroup._id, 'member', session)

  const cohortGroup = await findOrCreateGroup(
    { type: 'cohort', deptCode: user.deptCode, enrollmentYear: user.enrollmentYear },
    {
      type: 'cohort',
      deptCode: user.deptCode,
      facultyCode: user.facultyCode,
      enrollmentYear: user.enrollmentYear,
      name: `${user.department} ${user.enrollmentYear} Set`,
      parentGroupId: deptGroup._id
    },
    session
  )
  await joinGroup(user._id, cohortGroup._id, 'member', session)

  return { schoolGroup, facultyGroup, deptGroup, cohortGroup }
}

async function syncStaffGroups(user, options = {}) {
  const { session } = options
  // Reconcile previous institutional grants before applying the current role's
  // narrowly scoped memberships. This prevents stale HOD, Dean, SUG, DPR,
  // or super-admin group privileges surviving a role change.
  await resetManagedGroupPrivileges(user._id, session)

  const schoolGroup = await findOrCreateGroup(
    { type: 'school' },
    { type: 'school', name: 'FUASK Campus-Wide' },
    session
  )
  const isSuperAdmin = user.role === 'super_admin' || (Array.isArray(user.roles) && user.roles.includes('super_admin'))
  const isDpr = user.role === 'dpr' || (Array.isArray(user.roles) && user.roles.includes('dpr'))
  const schoolRole = isDpr || isSuperAdmin ? 'admin' : 'member'
  await joinGroup(user._id, schoolGroup._id, schoolRole, session)

  if (isDpr || isSuperAdmin) {
    return
  }
  if (user.role === 'sug') {
    const sugGroup = await findOrCreateGroup(
      { type: 'sug' },
      { type: 'sug', name: 'FUASK SUG', parentGroupId: schoolGroup._id },
      session
    )
    await joinGroup(user._id, sugGroup._id, 'admin', session)
    return
  }

  if (['dean', 'hod', 'lecturer'].includes(user.role)) {
    const facultyGroup = await findOrCreateFacultyGroup(user, schoolGroup, session)
    await joinGroup(user._id, facultyGroup._id, user.role === 'dean' ? 'oversight' : 'member', session)

    if (user.role === 'hod' || user.role === 'lecturer') {
      const deptGroup = await findOrCreateGroup(
        { type: 'department', deptCode: user.deptCode },
        { type: 'department', deptCode: user.deptCode, facultyCode: user.facultyCode, name: user.department, parentGroupId: facultyGroup._id },
        session
      )
      await joinGroup(user._id, deptGroup._id, user.role === 'hod' ? 'admin' : 'member', session)
    }
  }
}

module.exports = { syncStudentGroups, syncStaffGroups, findOrCreateGroup, joinGroup, resetManagedGroupPrivileges }
