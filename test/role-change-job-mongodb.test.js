const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const { randomUUID } = require('node:crypto')
const RoleChangeJob = require('../models/RoleChangeJob')
const { executeRoleChangeJob } = require('../utils/roleChangeJobs')

const uri = process.env.MONGODB_TEST_URI

function jobInput(userId, overrides = {}) {
  return {
    userId,
    activeUserId: userId,
    requestedBy: new mongoose.Types.ObjectId(),
    role: 'hod',
    deptCode: 'CSE',
    facultyCode: 'CPC',
    department: 'Computer Science',
    faculty: 'Computing',
    ...overrides
  }
}

test('RoleChangeJob MongoDB integration', { skip: !uri }, async t => {
  const isolatedDbName = `fuask_connect_ci_${randomUUID().replace(/-/g, '')}`
  await mongoose.connect(uri, { dbName: isolatedDbName, serverSelectionTimeoutMS: 10000 })
  try {
    await RoleChangeJob.init()

    await t.test('unique sparse index prevents two active jobs for one account', async () => {
      const userId = new mongoose.Types.ObjectId()
      await RoleChangeJob.create(jobInput(userId))
      await assert.rejects(
        RoleChangeJob.create(jobInput(userId)),
        error => error && error.code === 11000
      )
      await RoleChangeJob.deleteMany({ userId })
    })

    await t.test('atomic claim allows only one concurrent worker to acquire a pending job', async () => {
      const userId = new mongoose.Types.ObjectId()
      const job = await RoleChangeJob.create(jobInput(userId))
      const now = new Date()
      const claim = () => RoleChangeJob.findOneAndUpdate(
        {
          _id: job._id,
          $or: [
            { status: { $in: ['pending', 'failed'] } },
            { status: 'processing', lockedAt: { $lte: new Date(now.getTime() - 300000) } }
          ]
        },
        {
          $set: { status: 'processing', lockedAt: now, leaseToken: new mongoose.Types.ObjectId().toString() },
          $inc: { attempts: 1 }
        },
        { new: true }
      )

      const results = await Promise.all([claim(), claim()])
      assert.equal(results.filter(Boolean).length, 1)
      const stored = await RoleChangeJob.findById(job._id).select('+leaseToken')
      assert.equal(stored.status, 'processing')
      assert.equal(stored.attempts, 1)
      assert.ok(stored.leaseToken)
      await RoleChangeJob.deleteMany({ _id: job._id })
    })


    await t.test('production role-change executor permits only one concurrent worker', async () => {
      const userId = new mongoose.Types.ObjectId()
      const job = await RoleChangeJob.create(jobInput(userId))
      const events = []
      const user = {
        _id: userId,
        role: 'lecturer',
        roles: ['lecturer'],
        deptCode: 'CSE',
        facultyCode: 'CPC',
        department: 'Computer Science',
        faculty: 'Computing',
        tokenVersion: 4,
        async save() { events.push('user-saved') }
      }
      const dependencies = {
        RoleChangeJob,
        User: { async findById(id) { assert.equal(String(id), String(userId)); return user } },
        async syncStaffGroups() { events.push('groups-synced') },
        async recordAudit() { events.push('audit-recorded') },
        createLeaseToken: (() => { let n = 0; return () => `integration-worker-${++n}` })()
      }

      const results = await Promise.allSettled([
        executeRoleChangeJob(job._id, dependencies),
        executeRoleChangeJob(job._id, dependencies)
      ])

      assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
      assert.equal(results.filter(result => result.status === 'rejected').length, 1)
      const stored = await RoleChangeJob.findById(job._id)
      assert.equal(stored.status, 'completed')
      assert.equal(stored.attempts, 1)
      assert.equal(events.filter(event => event === 'user-saved').length, 1)
      assert.equal(events.filter(event => event === 'groups-synced').length, 1)
      assert.equal(events.filter(event => event === 'audit-recorded').length, 1)
      assert.equal(user.role, 'hod')
      assert.equal(user.tokenVersion, 5)
    })

    await t.test('expired processing lease can be reclaimed exactly once', async () => {
      const userId = new mongoose.Types.ObjectId()
      const oldLock = new Date(Date.now() - 6 * 60 * 1000)
      const job = await RoleChangeJob.create(jobInput(userId, {
        status: 'processing',
        lockedAt: oldLock,
        leaseToken: 'expired-worker'
      }))
      const staleBefore = new Date(Date.now() - 5 * 60 * 1000)
      const reclaim = () => RoleChangeJob.findOneAndUpdate(
        { _id: job._id, status: 'processing', lockedAt: { $lte: staleBefore } },
        {
          $set: { status: 'processing', lockedAt: new Date(), leaseToken: 'replacement-worker' },
          $inc: { attempts: 1 }
        },
        { new: true }
      )

      const results = await Promise.all([reclaim(), reclaim()])
      assert.equal(results.filter(Boolean).length, 1)
      const stored = await RoleChangeJob.findById(job._id).select('+leaseToken')
      assert.equal(stored.leaseToken, 'replacement-worker')
      assert.equal(stored.attempts, 1)
      await RoleChangeJob.deleteMany({ _id: job._id })
    })
  } finally {
    // Drop only this test run's isolated database; never clear a shared database.
    await mongoose.connection.dropDatabase()
    await mongoose.disconnect()
  }
})
