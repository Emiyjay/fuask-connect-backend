const test = require('node:test')
const assert = require('node:assert/strict')
const { executeRoleChangeJob, sameRoleState, STALE_PROCESSING_MS } = require('../utils/roleChangeJobs')

function makeFixture(overrides = {}) {
  const events = []
  const job = {
    _id: '507f1f77bcf86cd799439011',
    userId: '507f1f77bcf86cd799439012',
    activeUserId: '507f1f77bcf86cd799439012',
    requestedBy: '507f1f77bcf86cd799439013',
    role: 'hod',
    deptCode: 'CSE',
    facultyCode: 'CPC',
    department: 'Computer Science',
    faculty: 'Computing',
    status: 'pending',
    attempts: 0,
    leaseToken: undefined
  }
  const user = {
    _id: job.userId,
    role: 'lecturer',
    roles: ['lecturer'],
    deptCode: 'CSE',
    facultyCode: 'CPC',
    department: 'Computer Science',
    faculty: 'Computing',
    tokenVersion: 2,
    async save() { events.push('user:save') }
  }
  const dependencies = {
    RoleChangeJob: {
      async findOneAndUpdate(filter, update) {
        events.push('job:claim')
        assert.equal(filter._id, job._id)
        assert.equal(update.$set.status, 'processing')
        assert.equal(update.$inc.attempts, 1)
        Object.assign(job, update.$set)
        job.attempts += 1
        return job
      },
      async updateOne(filter, update) {
        events.push(`job:update:${update.$set.status || 'fence'}`)
        if (job._id !== filter._id || job.status !== filter.status || job.leaseToken !== filter.leaseToken) {
          return { matchedCount: 0 }
        }
        Object.assign(job, update.$set)
        for (const key of Object.keys(update.$unset || {})) delete job[key]
        return { matchedCount: 1 }
      }
    },
    User: { async findById() { events.push('user:load'); return user } },
    async syncStaffGroups(candidate) {
      events.push('groups:sync')
      assert.equal(candidate.role, 'hod')
      if (overrides.syncError) throw overrides.syncError
    },
    async recordAudit(event) {
      events.push('audit')
      assert.equal(event.action, 'user.role.updated')
      if (overrides.auditError) throw overrides.auditError
    },
    createLeaseToken: () => overrides.leaseToken || 'lease-worker-a',
    async startSession() {
      if (overrides.sessionError) throw overrides.sessionError
      return {
        async withTransaction(callback) {
          if (overrides.beforeTransaction) await overrides.beforeTransaction(job)
          const jobSnapshot = { ...job }
          const userSnapshot = { ...user }
          try {
            return await callback()
          } catch (error) {
            for (const key of Object.keys(job)) delete job[key]
            Object.assign(job, jobSnapshot)
            for (const key of Object.keys(user)) delete user[key]
            Object.assign(user, userSnapshot)
            throw error
          }
        },
        async endSession() {}
      }
    },
    now: () => new Date('2026-12-18T00:00:00.000Z')
  }
  return { events, job, user, dependencies }
}

test('role-change transaction fences, synchronizes, saves, audits and completes in order', async () => {
  const fixture = makeFixture()
  const result = await executeRoleChangeJob(fixture.job._id, fixture.dependencies)
  const fenceIndex = fixture.events.indexOf('job:update:fence')
  const syncIndex = fixture.events.indexOf('groups:sync')
  const saveIndex = fixture.events.indexOf('user:save')
  const auditIndex = fixture.events.indexOf('audit')
  const completionIndex = fixture.events.indexOf('job:update:completed')

  assert.ok(fenceIndex >= 0 && fenceIndex < syncIndex && syncIndex < saveIndex && saveIndex < auditIndex && auditIndex < completionIndex)
  assert.equal(result.job.status, 'completed')
  assert.equal(result.job.activeUserId, undefined)
  assert.equal(result.user.role, 'hod')
  assert.equal(result.user.roles[0], 'hod')
  assert.equal(result.user.tokenVersion, 3)
  assert.equal(fixture.job.leaseToken, undefined)
})

test('failed group synchronization rolls back the transaction and marks the owned job failed', async () => {
  const fixture = makeFixture({ syncError: new Error('membership store unavailable') })
  await assert.rejects(executeRoleChangeJob(fixture.job._id, fixture.dependencies), /membership store unavailable/)
  assert.equal(fixture.events.includes('user:save'), false)
  assert.equal(fixture.user.role, 'lecturer')
  assert.equal(fixture.user.tokenVersion, 2)
  assert.equal(fixture.job.status, 'failed')
  assert.match(fixture.job.lastError, /membership store unavailable/)
  assert.equal(fixture.job.activeUserId, fixture.job.userId)
  assert.equal(fixture.job.leaseToken, undefined)
})

test('audit failure rolls back account changes and leaves a retryable job', async () => {
  const fixture = makeFixture({ auditError: new Error('audit store unavailable') })
  await assert.rejects(executeRoleChangeJob(fixture.job._id, fixture.dependencies), /audit store unavailable/)
  assert.equal(fixture.job.status, 'failed')
  assert.equal(fixture.user.role, 'lecturer')
  assert.equal(fixture.user.tokenVersion, 2)
  assert.equal(sameRoleState(fixture.user, fixture.job), false)
})

test('retry after transaction rollback applies the role exactly once', async () => {
  const fixture = makeFixture()
  let auditAttempts = 0
  fixture.dependencies.recordAudit = async event => {
    auditAttempts += 1
    assert.equal(event.action, 'user.role.updated')
    if (auditAttempts === 1) throw new Error('temporary audit outage')
  }

  await assert.rejects(executeRoleChangeJob(fixture.job._id, fixture.dependencies), /temporary audit outage/)
  assert.equal(fixture.user.role, 'lecturer')
  assert.equal(fixture.user.tokenVersion, 2)

  const result = await executeRoleChangeJob(fixture.job._id, fixture.dependencies)
  assert.equal(result.job.status, 'completed')
  assert.equal(fixture.user.tokenVersion, 3)
  assert.equal(auditAttempts, 2)
  assert.equal(fixture.job.activeUserId, undefined)
})

test('MongoDB session initialization failure marks the still-owned job retryable', async () => {
  const fixture = makeFixture({ sessionError: new Error('MongoDB session unavailable') })
  await assert.rejects(
    executeRoleChangeJob(fixture.job._id, fixture.dependencies),
    /MongoDB session unavailable/
  )
  assert.equal(fixture.job.status, 'failed')
  assert.match(fixture.job.lastError, /MongoDB session unavailable/)
  assert.equal(fixture.job.activeUserId, fixture.job.userId)
  assert.equal(fixture.job.leaseToken, undefined)
  assert.equal(fixture.user.role, 'lecturer')
})

test('a worker whose lease was reclaimed before transaction fencing cannot change the account', async () => {
  const fixture = makeFixture({
    beforeTransaction(job) {
      job.leaseToken = 'lease-worker-b'
      job.lockedAt = new Date('2026-12-18T00:06:00.000Z')
      job.status = 'processing'
    }
  })

  await assert.rejects(
    executeRoleChangeJob(fixture.job._id, fixture.dependencies),
    error => error.code === 'ROLE_CHANGE_JOB_LEASE_LOST'
  )
  assert.equal(fixture.events.includes('groups:sync'), false)
  assert.equal(fixture.events.includes('user:save'), false)
  assert.equal(fixture.job.status, 'processing')
  assert.equal(fixture.job.leaseToken, 'lease-worker-b')
})

test('sameRoleState detects exact role and institutional scope match', () => {
  const user = {
    role: 'hod',
    roles: ['hod'],
    deptCode: 'CSE',
    facultyCode: 'CPC',
    department: 'Computer Science',
    faculty: 'Computing'
  }
  assert.equal(sameRoleState(user, { ...user }), true)
  assert.equal(sameRoleState(user, { ...user, deptCode: 'SE' }), false)
})

test('stale processing lease is bounded to the documented recovery window', () => {
  assert.equal(STALE_PROCESSING_MS, 5 * 60 * 1000)
})
