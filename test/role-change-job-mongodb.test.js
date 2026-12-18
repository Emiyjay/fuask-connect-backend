const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const { randomUUID } = require('node:crypto')
const RoleChangeJob = require('../models/RoleChangeJob')
const User = require('../models/User')
const Group = require('../models/Group')
const GroupMembership = require('../models/GroupMembership')
const AuditLog = require('../models/AuditLog')
const { recordAudit } = require('../utils/audit')
const { executeRoleChangeJob } = require('../utils/roleChangeJobs')
const { updateStudentAccountStatus } = require('../utils/studentAccountStatus')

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

    await t.test('transaction rollback restores user, institutional memberships and audit records', async () => {
      const user = await User.create({
        email: `role-transaction-${randomUUID()}@example.test`,
        passwordHash: 'test-only-password-hash',
        displayName: 'Transaction Test Staff',
        phoneNumber: `+23480${Date.now().toString().slice(-8)}`,
        role: 'lecturer',
        roles: ['lecturer'],
        department: 'Computer Science',
        faculty: 'Faculty of Computing',
        facultyCode: 'CPC',
        deptCode: 'CSC',
        tokenVersion: 7,
        isVerified: true
      })
      const school = await Group.create({ type: 'school', name: 'Test Campus' })
      const faculty = await Group.create({
        type: 'faculty',
        name: 'Faculty of Computing',
        facultyCode: 'CPC',
        parentGroupId: school._id
      })
      const department = await Group.create({
        type: 'department',
        name: 'Computer Science',
        deptCode: 'CSC',
        facultyCode: 'CPC',
        parentGroupId: faculty._id
      })
      await GroupMembership.create({ userId: user._id, groupId: school._id, role: 'admin' })
      await GroupMembership.create({ userId: user._id, groupId: department._id, role: 'member' })
      const job = await RoleChangeJob.create(jobInput(user._id, {
        requestedBy: user._id,
        role: 'hod',
        deptCode: 'CSC',
        facultyCode: 'CPC',
        department: 'Computer Science',
        faculty: 'Faculty of Computing'
      }))

      await assert.rejects(
        executeRoleChangeJob(job._id, {
          recordAudit: async (event, options) => {
            await recordAudit(event, options)
            throw new Error('forced failure after audit insert')
          }
        }),
        /forced failure after audit insert/
      )

      const persistedUser = await User.findById(user._id)
      const schoolMembership = await GroupMembership.findOne({ userId: user._id, groupId: school._id })
      const departmentMembership = await GroupMembership.findOne({ userId: user._id, groupId: department._id })
      const auditCount = await AuditLog.countDocuments({ targetId: user._id, action: 'user.role.updated' })
      const storedJob = await RoleChangeJob.findById(job._id)

      assert.equal(persistedUser.role, 'lecturer')
      assert.equal(persistedUser.tokenVersion, 7)
      assert.equal(schoolMembership.role, 'admin')
      assert.equal(departmentMembership.role, 'member')
      assert.equal(auditCount, 0)
      assert.equal(storedJob.status, 'failed')
    })

    await t.test('student status update commits account state and both audit events atomically', async () => {
      const serial = String(Math.floor(Math.random() * 10000)).padStart(4, '0')
      const user = await User.create({
        email: `status-transaction-${randomUUID()}@example.test`,
        passwordHash: 'test-only-password-hash',
        displayName: 'Status Transaction Student',
        matricNumber: `FUAS/CPC/CSE/26/${serial}`,
        role: 'student',
        roles: ['student'],
        department: 'Cyber Security',
        faculty: 'Faculty of Computing',
        facultyCode: 'CPC',
        deptCode: 'CSE',
        enrollmentYear: 2026,
        tokenVersion: 3,
        isVerified: true
      })

      const result = await updateStudentAccountStatus({
        userId: user._id,
        accountStatus: 'suspended',
        actorId: user._id
      })

      const persisted = await User.findById(user._id)
      const auditCount = await AuditLog.countDocuments({
        targetId: user._id,
        action: { $in: ['user.status.change.requested', 'user.status.updated'] }
      })
      assert.equal(result.accountStatus, 'suspended')
      assert.equal(persisted.accountStatus, 'suspended')
      assert.equal(persisted.tokenVersion, 4)
      assert.equal(auditCount, 2)
    })

    await t.test('out-of-department student status changes are rejected before any audit write', async () => {
      const serial = String(Math.floor(Math.random() * 10000)).padStart(4, '0')
      const user = await User.create({
        email: `status-scope-${randomUUID()}@example.test`,
        passwordHash: 'test-only-password-hash',
        displayName: 'Out of Scope Student',
        matricNumber: `FUAS/CPC/CSE/26/${serial}`,
        role: 'student',
        roles: ['student'],
        department: 'Cyber Security',
        faculty: 'Faculty of Computing',
        facultyCode: 'CPC',
        deptCode: 'CSE',
        enrollmentYear: 2026,
        tokenVersion: 2,
        isVerified: true
      })

      await assert.rejects(
        updateStudentAccountStatus({
          userId: user._id,
          accountStatus: 'suspended',
          actorId: user._id,
          authorizeTarget: target => target.deptCode === 'MED'
        }),
        error => error.code === 'STATUS_TARGET_OUT_OF_SCOPE' && error.status === 403
      )

      const persisted = await User.findById(user._id)
      const auditCount = await AuditLog.countDocuments({ targetId: user._id, action: /^user\.status\./ })
      assert.equal(persisted.accountStatus, 'active')
      assert.equal(persisted.tokenVersion, 2)
      assert.equal(auditCount, 0)
    })

    await t.test('student status update rolls back account and audit writes if completion audit fails', async () => {
      const serial = String(Math.floor(Math.random() * 10000)).padStart(4, '0')
      const user = await User.create({
        email: `status-rollback-${randomUUID()}@example.test`,
        passwordHash: 'test-only-password-hash',
        displayName: 'Status Rollback Student',
        matricNumber: `FUAS/CPC/CSE/26/${serial}`,
        role: 'student',
        roles: ['student'],
        department: 'Cyber Security',
        faculty: 'Faculty of Computing',
        facultyCode: 'CPC',
        deptCode: 'CSE',
        enrollmentYear: 2026,
        tokenVersion: 5,
        isVerified: true
      })
      let auditCalls = 0

      await assert.rejects(
        updateStudentAccountStatus({
          userId: user._id,
          accountStatus: 'expelled',
          actorId: user._id
        }, {
          recordAudit: async (event, options) => {
            auditCalls += 1
            await recordAudit(event, options)
            if (auditCalls === 2) throw new Error('forced completion audit failure')
          }
        }),
        /forced completion audit failure/
      )

      const persisted = await User.findById(user._id)
      const auditCount = await AuditLog.countDocuments({
        targetId: user._id,
        action: { $in: ['user.status.change.requested', 'user.status.updated'] }
      })
      assert.equal(persisted.accountStatus, 'active')
      assert.equal(persisted.tokenVersion, 5)
      assert.equal(auditCount, 0)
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
