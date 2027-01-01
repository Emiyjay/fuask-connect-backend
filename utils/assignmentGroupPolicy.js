const ASSIGNMENT_GROUP_LIMIT = 100
const ASSIGNMENT_VALUE_LIMIT = 500

function validateAssignmentRequest({ courseCode, sourceGroupId, mode, value }) {
  if (typeof courseCode !== 'string' || courseCode.trim().length < 2 || courseCode.trim().length > 32) {
    return 'A valid course code is required'
  }
  if (typeof sourceGroupId !== 'string' || !sourceGroupId.trim()) {
    return 'A valid source group is required'
  }
  if (!['size', 'count'].includes(mode)) {
    return 'mode must be "size" or "count"'
  }
  if (!Number.isSafeInteger(value) || value < 1 || value > ASSIGNMENT_VALUE_LIMIT) {
    return 'value must be a positive whole number within the allowed limit'
  }
  return null
}

function canManageAssignmentSource(actor, sourceGroup, membership) {
  if (!actor || !sourceGroup || sourceGroup.type !== 'course') return false
  if (actor.role === 'super_admin') return true
  if (!membership || membership.role !== 'admin') return false

  if (sourceGroup.deptCode && actor.deptCode !== sourceGroup.deptCode) return false
  if (sourceGroup.facultyCode && actor.facultyCode !== sourceGroup.facultyCode) return false

  return ['lecturer', 'hod', 'dean'].includes(actor.role)
}

function normalizeCourseCode(value) {
  return typeof value === 'string' ? value.trim().toUpperCase() : ''
}

module.exports = {
  ASSIGNMENT_GROUP_LIMIT,
  ASSIGNMENT_VALUE_LIMIT,
  validateAssignmentRequest,
  canManageAssignmentSource,
  normalizeCourseCode
}
