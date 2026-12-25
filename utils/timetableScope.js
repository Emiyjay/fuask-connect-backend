function buildHodTimetableScope(user) {
  return {
    deptCode: user.deptCode,
    facultyCode: user.facultyCode
  }
}

function buildHodTimetableRecord(user, fields) {
  return {
    ...fields,
    ...buildHodTimetableScope(user)
  }
}

module.exports = { buildHodTimetableScope, buildHodTimetableRecord }
