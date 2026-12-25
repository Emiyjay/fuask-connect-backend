function buildAdminScope(role, user, { departmentCodes = [], actorIds = [] } = {}) {
  const userFilter = role === 'hod'
    ? { deptCode: user.deptCode }
    : role === 'dean'
      ? { facultyCode: user.facultyCode }
      : {}

  const timetableFilter = { ...userFilter }

  let announcementFilter = {}
  if (role === 'hod') {
    announcementFilter = { deptCode: user.deptCode }
  } else if (role === 'dean') {
    announcementFilter = {
      $or: [
        { audience: 'all' },
        { facultyCode: user.facultyCode },
        { deptCode: { $in: departmentCodes } }
      ]
    }
  }

  let auditFilter = {}
  if (role === 'hod') {
    auditFilter = { 'metadata.deptCode': user.deptCode }
  } else if (role === 'dean') {
    auditFilter = {
      $or: [
        { 'metadata.facultyCode': user.facultyCode },
        { 'metadata.deptCode': { $in: departmentCodes } },
        { actor: { $in: actorIds } }
      ]
    }
  }

  return {
    userFilter,
    timetableFilter,
    announcementFilter,
    auditFilter,
    hasGlobalMarketplaceAccess: ['dpr', 'super_admin'].includes(role)
  }
}

module.exports = { buildAdminScope }
