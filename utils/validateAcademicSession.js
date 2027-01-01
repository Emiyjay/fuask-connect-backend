'use strict'

const ACADEMIC_SESSION_PATTERN = /^\\d{4}-\\d{4}$/

function isValidAcademicSession(value) {
  return typeof value === 'string' && ACADEMIC_SESSION_PATTERN.test(value.trim())
}

module.exports = { isValidAcademicSession }
