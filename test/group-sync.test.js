const test = require('node:test')
const assert = require('node:assert/strict')

const groupModelPath = require.resolve('../models/Group')
const membershipModelPath = require.resolve('../models/GroupMembership')
const utilityPath = require.resolve('../utils/groupSync')

function loadGroupSync({ groups = [], existingMembership = null } = {}) {
  const calls = { groupFind: [], updateMany: [], saves: 0 }
  require.cache[groupModelPath] = {
    id: groupModelPath,
    filename: groupModelPath,
    loaded: true,
    exports: {
      async find(filter) {
        calls.groupFind.push(filter)
        return groups
      },
      async findOne() { return null },
      async create(value) { return { _id: `group-${value.type}`, ...value } }
    }
  }
  require.cache[membershipModelPath] = {
    id: membershipModelPath,
    filename: membershipModelPath,
    loaded: true,
    exports: {
      async findOne() {
        if (!existingMembership) return null
        return {
          ...existingMembership,
          async save() { calls.saves += 1 }
        }
      },
      async updateMany(filter, update) {
        calls.updateMany.push({ filter, update })
        return { acknowledged: true }
      },
      async create(value) { return value }
    }
  }
  delete require.cache[utilityPath]
  return { utility: require('../utils/groupSync'), calls }
}

test('role reconciliation resets elevated memberships only in institution-managed groups', async () => {
  const managedGroups = [{ _id: 'school-1' }, { _id: 'faculty-1' }, { _id: 'department-1' }, { _id: 'sug-1' }]
  const { utility, calls } = loadGroupSync({ groups: managedGroups })

  await utility.resetManagedGroupPrivileges('user-1')

  assert.deepEqual(calls.groupFind, [{
    type: { $in: ['school', 'faculty', 'department', 'sug'] }
  }])
  assert.equal(calls.updateMany.length, 1)
  assert.deepEqual(calls.updateMany[0], {
    filter: {
      userId: 'user-1',
      groupId: { $in: managedGroups.map(group => group._id) },
      role: { $in: ['admin', 'oversight'] }
    },
    update: { $set: { role: 'member' } }
  })
})

test('role reconciliation does not issue a membership update when no managed groups exist', async () => {
  const { utility, calls } = loadGroupSync({ groups: [] })

  await utility.resetManagedGroupPrivileges('user-1')

  assert.equal(calls.updateMany.length, 0)
})

test('joinGroup demotes an existing managed membership when the requested role is lower', async () => {
  const existingMembership = { userId: 'user-1', groupId: 'group-1', role: 'admin' }
  const { utility, calls } = loadGroupSync({ existingMembership })

  const membership = await utility.joinGroup('user-1', 'group-1', 'member')

  assert.equal(membership.role, 'member')
  assert.equal(calls.saves, 1)
})
