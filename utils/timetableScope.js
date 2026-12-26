const { getDepartmentByCode } = require('./validateMatric')

function buildHodTimetableScope(user) {
  if (!user || user.role !== 'hod' || typeof user.deptCode !== 'string' || typeof user.facultyCode !== 'string') return null
  const department = getDepartmentByCode(user.deptCode)
  if (!department || department.facultyCode !== user.facultyCode) return null
  return { deptCode: department.deptCode, facultyCode: department.facultyCode }
}

function buildHodTimetableRecord(user, fields = {}) {
  const scope = buildHodTimetableScope(user)
  if (!scope) throw new Error('HOD account has no valid department/faculty assignment')
  const { deptCode, facultyCode, ...safeFields } = fields
  return { ...safeFields, ...scope }
}

module.exports = { buildHodTimetableScope, buildHodTimetableRecord }
