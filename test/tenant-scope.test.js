const test = require('node:test')
const assert = require('node:assert/strict')
const { getTenantId, withTenantScope } = require('../utils/tenantScope')

test('getTenantId returns the tenant resolved by tenantContext', () => {
  const tenantId = '65a000000000000000000001'
  assert.equal(getTenantId({ tenant: { _id: tenantId } }), tenantId)
})

test('getTenantId fails closed when tenant context is missing', () => {
  assert.equal(getTenantId({}), null)
  assert.equal(getTenantId({ tenant: null }), null)
  assert.equal(getTenantId(null), null)
})

test('withTenantScope adds the trusted institution ID to a query', () => {
  const tenantId = '65a000000000000000000001'
  assert.deepEqual(
    withTenantScope({ tenant: { _id: tenantId } }, { uploaderId: 'user-1' }),
    { uploaderId: 'user-1', institutionId: tenantId }
  )
})

test('withTenantScope fails closed without tenant context', () => {
  assert.equal(withTenantScope({}, { isPrivate: false }), null)
})

test('withTenantScope prevents a caller-supplied institution ID from overriding the tenant', () => {
  const tenantId = '65a000000000000000000001'
  const otherTenantId = '65a000000000000000000002'
  assert.deepEqual(
    withTenantScope(
      { tenant: { _id: tenantId } },
      { institutionId: otherTenantId, isPrivate: false }
    ),
    { institutionId: tenantId, isPrivate: false }
  )
})
