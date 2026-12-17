const test = require('node:test')
const assert = require('node:assert/strict')
const { hasRole } = require('../middleware/auth')

test('hasRole supports additive roles without changing the primary role', () => {
  const studentAdmin = { role: 'student', roles: ['student', 'super_admin'] }

  assert.equal(hasRole(studentAdmin, 'student'), true)
  assert.equal(hasRole(studentAdmin, 'super_admin'), true)
  assert.equal(hasRole(studentAdmin, 'hod'), false)
  assert.equal(studentAdmin.role, 'student')
})

test('hasRole preserves compatibility with legacy single-role accounts', () => {
  assert.equal(hasRole({ role: 'hod' }, 'hod'), true)
  assert.equal(hasRole({ role: 'hod' }, 'super_admin'), false)
})

test('hasRole safely rejects missing users and malformed role collections', () => {
  assert.equal(hasRole(null, 'student'), false)
  assert.equal(hasRole({}, 'student'), false)
  assert.equal(hasRole({ role: 'student', roles: 'super_admin' }, 'super_admin'), false)
})
