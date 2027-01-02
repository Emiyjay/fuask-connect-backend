const test = require('node:test')
const assert = require('node:assert/strict')
const { createTenantContext } = require('../middleware/tenantContext')

function response() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this },
    json(body) { this.body = body; return this }
  }
}

function request({ user = { _id: '507f1f77bcf86cd799439011' }, header = null } = {}) {
  return {
    user,
    get(name) { return name.toLowerCase() === 'x-institution-id' ? header : undefined }
  }
}

function models({ memberships = [], institution = { _id: '507f1f77bcf86cd799439012', status: 'active' } } = {}) {
  return {
    MembershipModel: {
      async findOne(query) {
        return {
          lean: async () => memberships.find(item =>
            String(item.institutionId) === String(query.institutionId) &&
            String(item.userId) === String(query.userId) &&
            item.status === query.status
          ) || null
        }
      },
      async find(query) {
        return memberships.filter(item => String(item.userId) === String(query.userId) && item.status === query.status)
      }
    },
    InstitutionModel: {
      async findOne(query) {
        return {
          lean: async () => institution && String(institution._id) === String(query._id) && institution.status === query.status
            ? institution
            : null
        }
      }
    }
  }
}

test('rejects requests without an authenticated user', async () => {
  const middleware = createTenantContext(models())
  const res = response()
  await middleware(request({ user: null }), res, () => assert.fail('next must not run'))
  assert.equal(res.statusCode, 401)
})

test('rejects an institution selector without active membership', async () => {
  const middleware = createTenantContext(models())
  const res = response()
  await middleware(request({ header: '507f1f77bcf86cd799439012' }), res, () => assert.fail('next must not run'))
  assert.equal(res.statusCode, 403)
})

test('resolves a single active membership and attaches tenant context', async () => {
  const membership = {
    institutionId: '507f1f77bcf86cd799439012',
    userId: '507f1f77bcf86cd799439011',
    role: 'student',
    status: 'active'
  }
  const institution = { _id: membership.institutionId, status: 'active', name: 'FUASK' }
  const middleware = createTenantContext(models({ memberships: [membership], institution }))
  const req = request()
  const res = response()
  let called = false
  await middleware(req, res, () => { called = true })
  assert.equal(called, true)
  assert.equal(req.tenant.name, 'FUASK')
  assert.equal(req.membership.role, 'student')
})

test('requires selection when a user has multiple active memberships', async () => {
  const memberships = ['507f1f77bcf86cd799439012', '507f1f77bcf86cd799439013'].map(institutionId => ({
    institutionId,
    userId: '507f1f77bcf86cd799439011',
    role: 'student',
    status: 'active'
  }))
  const middleware = createTenantContext(models({ memberships }))
  const res = response()
  await middleware(request(), res, () => assert.fail('next must not run'))
  assert.equal(res.statusCode, 409)
  assert.equal(res.body.institutions.length, 2)
})

test('rejects inactive institutions', async () => {
  const membership = {
    institutionId: '507f1f77bcf86cd799439012',
    userId: '507f1f77bcf86cd799439011',
    role: 'student',
    status: 'active'
  }
  const middleware = createTenantContext(models({ memberships: [membership], institution: null }))
  const res = response()
  await middleware(request(), res, () => assert.fail('next must not run'))
  assert.equal(res.statusCode, 403)
})
