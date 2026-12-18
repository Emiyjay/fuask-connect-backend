function hasDepartmentScope(user) {
  return Boolean(user && typeof user.deptCode === 'string' && user.deptCode.trim())
}

function isWithinDepartmentScope(user, target) {
  return hasDepartmentScope(user) &&
    Boolean(target && typeof target.deptCode === 'string' && target.deptCode.trim()) &&
    target.deptCode === user.deptCode
}

module.exports = { hasDepartmentScope, isWithinDepartmentScope }
