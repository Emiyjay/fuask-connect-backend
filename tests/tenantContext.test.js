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

function query(value) {
  return { lean: async () => value }
}

function models({ memberships = [], institution = { _id: '507f1f77bcf86cd799439012', status: 'active' } } = {}) {
  return {
    MembershipModel: {
      findOne(criteria) {
        return query(memberships.find(item =>
          String(item.institutionId) === String(criteria.institutionId) &&
          String(item.userId) === String(criteria.userId) &&
          item.status === criteria.status
        ) || null)
      },
      find(criteria) {
        return query(memberships.filter(item =>
          String(item.userId) === String(criteria.userId) && item.status === criteria.status
        ))
      }
    },
    InstitutionModel: {
      findOne(criteria) {
        const items = Array.isArray(institution) ? institution : (institution ? [institution] : [])
        return query(items.find(item => String(item._id) === String(criteria._id) &&
          item.status === criteria.status) || null)
      },
      find(criteria) {
        const items = Array.isArray(institution) ? institution : (institution ? [institution] : [])
        const ids = criteria._id.$in.map(String)
        return {
          select() {
            return query(items.filter(item => ids.includes(String(item._id)) &&
              item.status === criteria.status))
          }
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

test('rejects malformed institution selectors', async () => {
  const middleware = createTenantContext(models())
  const res = response()
  await middleware(request({ header: 'not-an-object-id' }), res, () => assert.fail('next must not run'))
  assert.equal(res.statusCode, 400)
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

test('resolves the explicitly selected active institution', async () => {
  const membership = {
    institutionId: '507f1f77bcf86cd799439012',
    userId: '507f1f77bcf86cd799439011',
    role: 'lecturer',
    status: 'active'
  }
  const institution = { _id: membership.institutionId, status: 'active', name: 'FUASK' }
  const middleware = createTenantContext(models({ memberships: [membership], institution }))
  const req = request({ header: membership.institutionId })
  const res = response()
  let called = false
  await middleware(req, res, () => { called = true })
  assert.equal(called, true)
  assert.equal(req.tenant.name, 'FUASK')
  assert.equal(req.membership.role, 'lecturer')
})

test('requires selection when a user has multiple active memberships', async () => {
  const memberships = ['507f1f77bcf86cd799439012', '507f1f77bcf86cd799439013'].map(institutionId => ({
    institutionId,
    userId: '507f1f77bcf86cd799439011',
    role: 'student',
    status: 'active'
  }))
  const institutions = memberships.map(item => ({ _id: item.institutionId, status: 'active' }))
  const middleware = createTenantContext(models({ memberships, institution: institutions }))
  const res = response()
  await middleware(request(), res, () => assert.fail('next must not run'))
  assert.equal(res.statusCode, 409)
  assert.equal(res.body.institutions.length, 2)
})

test('filters inactive institutions before returning institution choices', async () => {
  const memberships = ['507f1f77bcf86cd799439012', '507f1f77bcf86cd799439013'].map(institutionId => ({
    institutionId,
    userId: '507f1f77bcf86cd799439011',
    role: 'student',
    status: 'active'
  }))
  const institutions = [{ _id: memberships[0].institutionId, status: 'active', name: 'FUASK' }]
  const middleware = createTenantContext(models({ memberships, institution: institutions }))
  const req = request()
  const res = response()
  let called = false
  await middleware(req, res, () => { called = true })
  assert.equal(called, true)
  assert.equal(req.tenant.name, 'FUASK')
  assert.equal(req.membership.institutionId, memberships[0].institutionId)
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
