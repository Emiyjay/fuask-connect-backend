'use strict'

function validateCourseEnrollmentCode(value) {
  if (typeof value !== 'string') return null
  const normalized = value.trim().toUpperCase()
  if (!/^[A-Z0-9][A-Z0-9-]{2,31}$/.test(normalized)) return null
  return normalized
}

// A course code is not proof of staff responsibility. Staff privileges must
// come from an independently authorized membership-provisioning workflow.
function courseEnrollmentMembershipRole() {
  return 'member'
}

module.exports = { validateCourseEnrollmentCode, courseEnrollmentMembershipRole }
