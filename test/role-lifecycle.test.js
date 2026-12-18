const test = require('node:test')
const assert = require('node:assert/strict')
const { synchronizeBeforeRoleCommit } = require('../utils/roleLifecycle')

test('role lifecycle synchronizes group permissions before saving the account role', async () => {
  const events = []
  const user = {
    async save() { events.push('save') }
  }

  await synchronizeBeforeRoleCommit(user, async candidate => {
    assert.equal(candidate, user)
    events.push('sync')
  })

  assert.deepEqual(events, ['sync', 'save'])
})

test('role lifecycle does not save the account when group synchronization fails', async () => {
  let saveCalled = false
  const user = {
    async save() { saveCalled = true }
  }

  await assert.rejects(
    synchronizeBeforeRoleCommit(user, async () => {
      throw new Error('group sync failed')
    }),
    /group sync failed/
  )

  assert.equal(saveCalled, false)
})

test('role lifecycle rejects missing dependencies without attempting a save', async () => {
  await assert.rejects(
    synchronizeBeforeRoleCommit(null, async () => {}),
    /user document and group synchronization function/
  )
})
