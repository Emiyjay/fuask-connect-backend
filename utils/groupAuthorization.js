const RESTRICTED_GROUP_TYPES = ['school', 'faculty', 'department', 'sug']

function canGenerateAssignmentGroups(user, sourceGroup, courseCode) {
  if (!user) return false
  const roles = new Set([user.role, ...(Array.isArray(user.roles) ? user.roles : [])].filter(Boolean))
  if (!roles.has('super_admin')) return false
  if (!sourceGroup || sourceGroup.type !== 'course') return false
  if (typeof sourceGroup.courseCode !== 'string' || typeof courseCode !== 'string') return false
  return sourceGroup.courseCode.trim().toUpperCase() === courseCode.trim().toUpperCase()
}

function hasCurrentInstitutionalGroupPrivilege(user, group, membership) {
  if (!user || !group || !membership) return false
  const roles = new Set([user.role, ...(Array.isArray(user.roles) ? user.roles : [])].filter(Boolean))
  if (group.type === 'school') {
    return membership.role === 'admin' && (roles.has('dpr') || roles.has('super_admin'))
  }
  if (group.type === 'faculty') {
    return membership.role === 'oversight' && roles.has('dean') &&
      Boolean(user.facultyCode) && user.facultyCode === group.facultyCode
  }
  if (group.type === 'department') {
    return membership.role === 'admin' && roles.has('hod') &&
      Boolean(user.deptCode) && user.deptCode === group.deptCode
  }
  if (group.type === 'sug') {
    return membership.role === 'admin' && roles.has('sug')
  }
  return false
}

function canManageGroup(user, group, membership) {
  if (!membership) return false
  if (RESTRICTED_GROUP_TYPES.includes(group?.type)) {
    return hasCurrentInstitutionalGroupPrivilege(user, group, membership)
  }
  return ['admin', 'oversight'].includes(membership.role)
}

module.exports = {
  RESTRICTED_GROUP_TYPES,
  canGenerateAssignmentGroups,
  hasCurrentInstitutionalGroupPrivilege,
  canManageGroup
}
