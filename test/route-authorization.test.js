const test = require('node:test')
const assert = require('node:assert/strict')
const express = require('express')
const http = require('node:http')
const path = require('node:path')

const AUTH_PATH = require.resolve('../middleware/auth')

function loadRoute(routePath, user) {
  const absoluteRoutePath = require.resolve(routePath)

  delete require.cache[absoluteRoutePath]
  require.cache[AUTH_PATH] = {
    id: AUTH_PATH,
    filename: AUTH_PATH,
    loaded: true,
    exports: {
      protect(req, res, next) {
        req.user = user
        next()
      },
      hasRole(candidate, role) {
        if (!candidate) return false
        const roles = new Set([candidate.role, ...(Array.isArray(candidate.roles) ? candidate.roles : [])].filter(Boolean))
        return roles.has(role)
      }
    }
  }

  return require(routePath)
}

async function requestRoute(routePath, user, method, requestPath, body) {
  const app = express()
  app.use(express.json())
  app.use('/api', loadRoute(routePath, user))
  app.use((req, res) => res.status(404).json({ success: false, error: 'not found' }))

  const server = http.createServer(app)

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })

  try {
    const { port } = server.address()
    const response = await fetch(`http://127.0.0.1:${port}/api${requestPath}`, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    })

    const text = await response.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {}

    return { status: response.status, body: json, raw: text }
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

test('route authorization boundaries reject cross-scope and unauthorized requests', async () => {
  const cseStudent = {
    _id: '507f1f77bcf86cd799439011',
    role: 'student',
    deptCode: 'CSE',
    facultyCode: 'CPC',
    level: '200'
  }

  const cseHod = {
    ...cseStudent,
    role: 'hod',
    _id: '507f1f77bcf86cd799439013'
  }

  const cpcDean = {
    ...cseStudent,
    role: 'dean',
    _id: '507f1f77bcf86cd799439014'
  }

  const medDean = {
    ...cseStudent,
    role: 'dean',
    facultyCode: 'MED',
    _id: '507f1f77bcf86cd799439015'
  }

  const superAdmin = {
    ...cseStudent,
    role: 'super_admin',
    _id: '507f1f77bcf86cd799439017'
  }

  const unscopedHod = {
    _id: '507f1f77bcf86cd799439019',
    role: 'hod'
  }

  const unscopedHodAuditDenied = await requestRoute('../routes/admin', unscopedHod, 'GET', '/audit')
  assert.equal(unscopedHodAuditDenied.status, 403)

  const unscopedHodOverviewDenied = await requestRoute('../routes/admin', unscopedHod, 'GET', '/overview')
  assert.equal(unscopedHodOverviewDenied.status, 403)

  const unscopedHodAnnouncementManage = await requestRoute('../routes/announcements', unscopedHod, 'GET', '/manage')
  assert.equal(unscopedHodAnnouncementManage.status, 403)

  const unscopedHodDirectory = await requestRoute('../routes/student-directory', unscopedHod, 'GET', '/')
  assert.equal(unscopedHodDirectory.status, 403)

  const unscopedDean = { _id: '507f1f77bcf86cd799439020', role: 'dean' }
  const unscopedDeanAnnouncementManage = await requestRoute('../routes/announcements', unscopedDean, 'GET', '/manage')
  assert.equal(unscopedDeanAnnouncementManage.status, 403)

  const unscopedDeanDirectory = await requestRoute('../routes/student-directory', unscopedDean, 'GET', '/')
  assert.equal(unscopedDeanDirectory.status, 403)

  const unscopedTimetableHod = { _id: '507f1f77bcf86cd799439021', role: 'hod', deptCode: '   ', facultyCode: 'CPC' }
  const unscopedTimetableOverview = await requestRoute('../routes/timetable-admin', unscopedTimetableHod, 'GET', '/overview')
  assert.equal(unscopedTimetableOverview.status, 403)

  const mismatchedTimetableHod = { _id: '507f1f77bcf86cd799439022', role: 'hod', deptCode: 'CSE', facultyCode: 'MED' }
  const mismatchedTimetableOverview = await requestRoute('../routes/timetable-admin', mismatchedTimetableHod, 'GET', '/overview')
  assert.equal(mismatchedTimetableOverview.status, 403)

  const timetableCrossStudent = await requestRoute('../routes/timetable', cseStudent, 'GET', '/department/SE')
  assert.equal(timetableCrossStudent.status, 403)

  const timetableCrossDean = await requestRoute('../routes/timetable', medDean, 'GET', '/department/CSE')
  assert.equal(timetableCrossDean.status, 403)

  const additiveHod = { ...cseStudent, roles: ['student', 'hod'] }
  const additiveHodCrossDepartment = await requestRoute('../routes/timetable', additiveHod, 'GET', '/department/SE')
  assert.equal(additiveHodCrossDepartment.status, 403)

  const timetableStudentWrite = await requestRoute('../routes/timetable', cseStudent, 'POST', '/', {
    deptCode: 'CSE', facultyCode: 'CPC', level: '200', courseCode: 'CYB201',
    courseTitle: 'Cybersecurity', dayOfWeek: 'Monday', startTime: '08:00',
    endTime: '10:00', venue: 'Lab'
  })
  assert.equal(timetableStudentWrite.status, 403)

  const timetableHodCrossDepartment = await requestRoute('../routes/timetable', cseHod, 'POST', '/', {
    deptCode: 'SE', facultyCode: 'CPC', level: '200', courseCode: 'SEN201',
    courseTitle: 'Software Engineering', dayOfWeek: 'Monday', startTime: '08:00',
    endTime: '10:00', venue: 'Lab'
  })
  assert.equal(timetableHodCrossDepartment.status, 403)

  const timetableHodBadFaculty = await requestRoute('../routes/timetable', cseHod, 'POST', '/', {
    deptCode: 'CSE', facultyCode: 'MED', level: '200', courseCode: 'CYB201',
    courseTitle: 'Cybersecurity', dayOfWeek: 'Monday', startTime: '08:00',
    endTime: '10:00', venue: 'Lab'
  })
  assert.equal(timetableHodBadFaculty.status, 400)

  const timetableInvalidId = await requestRoute('../routes/timetable', cseHod, 'DELETE', '/not-an-object-id')
  assert.equal(timetableInvalidId.status, 400)

  const announcementGlobalHod = await requestRoute('../routes/announcements', cseHod, 'POST', '/', {
    title: 'Test', body: 'Test', audience: 'all'
  })
  assert.equal(announcementGlobalHod.status, 403)

  const announcementFacultyCrossDean = await requestRoute('../routes/announcements', cpcDean, 'POST', '/', {
    title: 'Test', body: 'Test', audience: 'faculty', facultyCode: 'MED'
  })
  assert.equal(announcementFacultyCrossDean.status, 403)

  const announcementDepartmentCrossDean = await requestRoute('../routes/announcements', cpcDean, 'POST', '/', {
    title: 'Test', body: 'Test', audience: 'department', deptCode: 'MBBS'
  })
  assert.equal(announcementDepartmentCrossDean.status, 403)

  const announcementLevelCrossDean = await requestRoute('../routes/announcements', cpcDean, 'POST', '/', {
    title: 'Test', body: 'Test', audience: 'level', deptCode: 'MBBS', level: '200'
  })
  assert.equal(announcementLevelCrossDean.status, 403)

  const announcementInvalidId = await requestRoute('../routes/announcements', cseHod, 'DELETE', '/not-an-object-id')
  assert.equal(announcementInvalidId.status, 400)

  const directoryStudentDenied = await requestRoute('../routes/student-directory', cseStudent, 'GET', '/')
  assert.equal(directoryStudentDenied.status, 403)

  const directoryInvalidId = await requestRoute('../routes/student-directory', cseHod, 'GET', '/not-an-object-id')
  assert.equal(directoryInvalidId.status, 400)

  const ordinaryStudentStatusDenied = await requestRoute('../routes/admin', cseStudent, 'PATCH', '/users/not-an-object-id/status', {
    accountStatus: 'suspended'
  })
  assert.equal(ordinaryStudentStatusDenied.status, 403)

  const additiveHodStatusInvalidId = await requestRoute('../routes/admin', additiveHod, 'PATCH', '/users/not-an-object-id/status', {
    accountStatus: 'suspended'
  })
  assert.equal(additiveHodStatusInvalidId.status, 400)

  const superAdminStatusInvalidId = await requestRoute('../routes/admin', superAdmin, 'PATCH', '/users/not-an-object-id/status', {
    accountStatus: 'suspended'
  })
  assert.equal(superAdminStatusInvalidId.status, 400)

  const promoteNonSuperAdmin = await requestRoute('../routes/admin', cseHod, 'PATCH', '/users/507f1f77bcf86cd799439011/promote', {
    role: 'dean', facultyCode: 'CPC'
  })
  assert.equal(promoteNonSuperAdmin.status, 403)

  const promoteInvalidId = await requestRoute('../routes/admin', superAdmin, 'PATCH', '/users/not-an-object-id/promote', {
    role: 'dean', facultyCode: 'CPC'
  })
  assert.equal(promoteInvalidId.status, 400)

  const additiveSuperAdmin = {
    ...cseStudent,
    roles: ['student', 'super_admin'],
    _id: '507f1f77bcf86cd799439018'
  }
  const additiveAdminInvalidId = await requestRoute('../routes/admin', additiveSuperAdmin, 'PATCH', '/users/not-an-object-id/promote', {
    role: 'dean', facultyCode: 'CPC'
  })
  assert.equal(additiveAdminInvalidId.status, 400)

  const ordinaryStudentAdminDenied = await requestRoute('../routes/admin', cseStudent, 'PATCH', '/users/not-an-object-id/promote', {
    role: 'dean', facultyCode: 'CPC'
  })
  assert.equal(ordinaryStudentAdminDenied.status, 403)

  const marketplaceVerifyStudentDenied = await requestRoute('../routes/marketplace', cseStudent, 'PATCH', '/businesses/not-an-object-id/verify', {
    decision: 'approved'
  })
  assert.equal(marketplaceVerifyStudentDenied.status, 403)

  const marketplaceVerifyInvalidId = await requestRoute('../routes/marketplace', superAdmin, 'PATCH', '/businesses/not-an-object-id/verify', {
    decision: 'approved'
  })
  assert.equal(marketplaceVerifyInvalidId.status, 400)

  const marketplacePromotionStudentDenied = await requestRoute('../routes/marketplace', cseStudent, 'PATCH', '/businesses/not-an-object-id/feature', {
    enabled: true, days: 7
  })
  assert.equal(marketplacePromotionStudentDenied.status, 403)

  const marketplacePromotionInvalidDays = await requestRoute('../routes/marketplace', superAdmin, 'PATCH', '/businesses/507f1f77bcf86cd799439011/feature', {
    enabled: true, days: 31
  })
  assert.equal(marketplacePromotionInvalidDays.status, 400)

  const marketplacePromotionInvalidEnabled = await requestRoute('../routes/marketplace', superAdmin, 'PATCH', '/businesses/507f1f77bcf86cd799439011/feature', {
    enabled: 'true', days: 7
  })
  assert.equal(marketplacePromotionInvalidEnabled.status, 400)

  const ordinaryStudentRecoveryQueueDenied = await requestRoute('../routes/admin', cseStudent, 'GET', '/role-changes')
  assert.equal(ordinaryStudentRecoveryQueueDenied.status, 403)

  const ordinaryStudentRecoveryRetryDenied = await requestRoute('../routes/admin', cseStudent, 'PATCH', '/role-changes/not-an-object-id/retry')
  assert.equal(ordinaryStudentRecoveryRetryDenied.status, 403)

  const superAdminRecoveryInvalidId = await requestRoute('../routes/admin', superAdmin, 'PATCH', '/role-changes/not-an-object-id/retry')
  assert.equal(superAdminRecoveryInvalidId.status, 400)
})
