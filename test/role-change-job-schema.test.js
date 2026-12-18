const test = require('node:test')
const assert = require('node:assert/strict')
const RoleChangeJob = require('../models/RoleChangeJob')

test('role-change jobs declare a unique sparse active-user lock index', () => {
  const indexes = RoleChangeJob.schema.indexes()
  const lockIndex = indexes.find(([keys]) => keys.activeUserId === 1)

  assert.ok(lockIndex, 'activeUserId lock index must be declared')
  assert.deepEqual(lockIndex[0], { activeUserId: 1 })
  assert.equal(lockIndex[1].unique, true)
  assert.equal(lockIndex[1].sparse, true)
})

test('role-change recovery queue has a status and creation-time index', () => {
  const indexes = RoleChangeJob.schema.indexes()
  assert.ok(indexes.some(([keys]) =>
    keys.status === 1 && keys.createdAt === 1
  ))
})

test('completed jobs can release the active-user lock by omitting activeUserId', () => {
  const path = RoleChangeJob.schema.path('activeUserId')
  assert.equal(path.options.default, undefined)
})

test('worker lease token is optional and excluded from ordinary query projections', () => {
  const path = RoleChangeJob.schema.path('leaseToken')
  assert.equal(path.options.default, undefined)
  assert.equal(path.options.select, false)
})
