const test = require('node:test')
const assert = require('node:assert/strict')
const { hasRole } = require('../middleware/auth')
const { replacePrimaryRole } = require('../utils/roleAssignment')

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


test('hasRole always retains the primary role when an additive roles array is incomplete', () => {
  const account = { role: 'student', roles: ['super_admin'] }
  assert.equal(hasRole(account, 'student'), true)
  assert.equal(hasRole(account, 'super_admin'), true)
})

test('staff role replacement clears stale additive privileges explicitly', () => {
  const account = { role: 'hod', roles: ['hod', 'super_admin', 'dpr'] }
  const result = replacePrimaryRole(account, 'lecturer')

  assert.equal(result, account)
  assert.equal(account.role, 'lecturer')
  assert.deepEqual(account.roles, ['lecturer'])
  assert.equal(hasRole(account, 'super_admin'), false)
  assert.equal(hasRole(account, 'lecturer'), true)
})

test('role replacement rejects missing accounts and invalid role values', () => {
  assert.throws(() => replacePrimaryRole(null, 'hod'), TypeError)
  assert.throws(() => replacePrimaryRole({ role: 'hod' }, ''), TypeError)
})
