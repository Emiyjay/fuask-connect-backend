const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const { randomUUID } = require('node:crypto')
const Announcement = require('../models/Announcement')
const AuditLog = require('../models/AuditLog')
const Business = require('../models/Business')
const { runAuditedMutation } = require('../utils/runAuditedMutation')

const uri = process.env.MONGODB_TEST_URI

test('audited mutation MongoDB transaction integration', { skip: !uri }, async t => {
  const dbName = `fuask_audit_ci_${randomUUID().replace(/-/g, '')}`
  await mongoose.connect(uri, { dbName, serverSelectionTimeoutMS: 10000 })
  try {
    // MongoDB transactions cannot create a new collection as part of a write.
    // Ensure both collections exist before opening the transaction under test.
    await Promise.all([Announcement.createCollection(), AuditLog.createCollection(), Business.createCollection()])
    await t.test('announcement and audit record commit together', async () => {
      const actor = new mongoose.Types.ObjectId()
      let created
      try {
        created = await runAuditedMutation(async session => {
        const [announcement] = await Announcement.create([{
          title: 'Integration test announcement',
          body: 'Transaction success case',
          audience: 'all',
          createdBy: actor
        }], { session })
        return {
          result: announcement,
          audit: {
            actor,
            action: 'announcement.created',
            targetType: 'Announcement',
            targetId: announcement._id,
            metadata: { audience: 'all' }
          }
        }
        })
      } catch (error) {
        assert.fail(`Audited announcement transaction failed: ${error.cause?.message || error.message}`)
      }

      assert.ok(await Announcement.findById(created._id))
      assert.equal(await AuditLog.countDocuments({ targetId: created._id, action: 'announcement.created' }), 1)
    })

    await t.test('marketplace business and submission audit commit together', async () => {
      const actor = new mongoose.Types.ObjectId()
      const business = await runAuditedMutation(async session => {
        const [created] = await Business.create([{
          submittedBy: actor,
          name: 'Integration Test Services',
          description: 'Marketplace transaction success case',
          location: 'FUASK campus',
          contactPhone: '08000000000',
          publicId: 'test/business-image',
          resourceType: 'image'
        }], { session })
        return {
          result: created,
          audit: {
            actor,
            action: 'business.submitted',
            targetType: 'Business',
            targetId: created._id,
            metadata: { category: created.category, hasImage: true }
          }
        }
      })

      const persisted = await Business.findById(business._id)
      assert.ok(persisted)
      assert.equal(persisted.publicId, 'test/business-image')
      assert.equal(await AuditLog.countDocuments({ targetId: business._id, action: 'business.submitted' }), 1)
    })

    await t.test('invalid audit record rolls back announcement creation', async () => {
      const actor = new mongoose.Types.ObjectId()
      let announcementId
      await assert.rejects(runAuditedMutation(async session => {
        const [announcement] = await Announcement.create([{
          title: 'Must roll back',
          body: 'Audit validation failure',
          audience: 'all',
          createdBy: actor
        }], { session })
        announcementId = announcement._id
        return {
          result: announcement,
          audit: {
            actor: null,
            action: 'announcement.created',
            targetType: 'Announcement',
            targetId: announcement._id
          }
        }
      }))

      assert.equal(await Announcement.countDocuments({ _id: announcementId }), 0)
      assert.equal(await AuditLog.countDocuments({ targetId: announcementId }), 0)
    })
  } finally {
    await mongoose.connection.dropDatabase()
    await mongoose.disconnect()
  }
})
