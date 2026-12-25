const test = require('node:test')
const assert = require('node:assert/strict')
const { buildAdminScope } = require('../utils/adminScope')

test('HOD administrative data remains restricted to the assigned department', () => {
  const scope = buildAdminScope('hod', { deptCode: 'CSE', facultyCode: 'CPC' })

  assert.deepEqual(scope.userFilter, { deptCode: 'CSE' })
  assert.deepEqual(scope.timetableFilter, { deptCode: 'CSE' })
  assert.deepEqual(scope.announcementFilter, { deptCode: 'CSE' })
  assert.deepEqual(scope.auditFilter, { 'metadata.deptCode': 'CSE' })
  assert.equal(scope.hasGlobalMarketplaceAccess, false)
})

test('Dean administrative data is restricted to the assigned faculty', () => {
  const actorIds = ['faculty-user-1', 'faculty-user-2']
  const scope = buildAdminScope(
    'dean',
    { facultyCode: 'CPC' },
    { departmentCodes: ['CSE', 'SWE', 'IFT'], actorIds }
  )

  assert.deepEqual(scope.userFilter, { facultyCode: 'CPC' })
  assert.deepEqual(scope.timetableFilter, { facultyCode: 'CPC' })
  assert.deepEqual(scope.announcementFilter, {
    $or: [
      { audience: 'all' },
      { facultyCode: 'CPC' },
      { deptCode: { $in: ['CSE', 'SWE', 'IFT'] } }
    ]
  })
  assert.deepEqual(scope.auditFilter, {
    $or: [
      { 'metadata.facultyCode': 'CPC' },
      { 'metadata.deptCode': { $in: ['CSE', 'SWE', 'IFT'] } },
      { actor: { $in: actorIds } }
    ]
  })
  assert.equal(scope.hasGlobalMarketplaceAccess, false)
})

test('central administrators retain institution-wide administrative scope', () => {
  for (const role of ['dpr', 'super_admin']) {
    const scope = buildAdminScope(role, {})

    assert.deepEqual(scope.userFilter, {})
    assert.deepEqual(scope.timetableFilter, {})
    assert.deepEqual(scope.announcementFilter, {})
    assert.deepEqual(scope.auditFilter, {})
    assert.equal(scope.hasGlobalMarketplaceAccess, true)
  }
})
