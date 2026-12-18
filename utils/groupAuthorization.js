function canGenerateAssignmentGroups(user, sourceGroup, courseCode) {
  if (!user) return false
  const roles = new Set([user.role, ...(Array.isArray(user.roles) ? user.roles : [])].filter(Boolean))
  if (!roles.has('super_admin')) return false
  if (!sourceGroup || sourceGroup.type !== 'course') return false
  if (typeof sourceGroup.courseCode !== 'string' || typeof courseCode !== 'string') return false
  return sourceGroup.courseCode.trim().toUpperCase() === courseCode.trim().toUpperCase()
}

module.exports = { canGenerateAssignmentGroups }
