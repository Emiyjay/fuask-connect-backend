const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const { randomUUID } = require('node:crypto')
const { countDuplicateGroups } = require('../utils/indexPreflight')

const uri = process.env.MONGODB_TEST_URI

test('critical index duplicate preflight MongoDB integration', { skip: !uri }, async t => {
  const dbName = 'fuask_index_preflight_' + randomUUID().replace(/-/g, '')
  await mongoose.connect(uri, { dbName, serverSelectionTimeoutMS: 10000 })
  try {
    const collection = mongoose.connection.db.collection('preflightfixtures')

    await t.test('reports duplicate compound keys and affected document count', async () => {
      await collection.insertMany([
        { deptCode: 'CSE', level: '200L', dayOfWeek: 'Monday' },
        { deptCode: 'CSE', level: '200L', dayOfWeek: 'Monday' },
        { deptCode: 'CSE', level: '300L', dayOfWeek: 'Monday' },
        { deptCode: 'CYB', level: '200L', dayOfWeek: 'Tuesday' }
      ])

      const result = await countDuplicateGroups(collection, ['deptCode', 'level', 'dayOfWeek'])
      assert.equal(result.duplicateGroups, 1)
      assert.equal(result.affectedDocuments, 2)
    })


    await t.test('detects duplicate null-like keys in non-sparse compound indexes', async () => {
      await collection.deleteMany({})
      await collection.insertMany([
        { deptCode: 'CSE', level: '200L' },
        { deptCode: 'CSE', level: '200L' },
        { deptCode: 'CSE', level: '300L' }
      ])

      const result = await countDuplicateGroups(collection, ['deptCode', 'level', 'dayOfWeek'])
      assert.equal(result.duplicateGroups, 1)
      assert.equal(result.affectedDocuments, 2)
    })

    await t.test('ignores documents missing sparse-index fields', async () => {
      await collection.deleteMany({})
      await collection.insertMany([
        { activeUserId: new mongoose.Types.ObjectId() },
        { activeUserId: new mongoose.Types.ObjectId() },
        { status: 'completed' }
      ])

      const result = await countDuplicateGroups(collection, ['activeUserId'], { sparse: true })
      assert.equal(result.duplicateGroups, 0)
      assert.equal(result.affectedDocuments, 0)
    })

    await t.test('reports duplicate active account jobs', async () => {
      await collection.deleteMany({})
      const activeUserId = new mongoose.Types.ObjectId()
      await collection.insertMany([
        { activeUserId, status: 'pending' },
        { activeUserId, status: 'failed' },
        { status: 'completed' }
      ])

      const result = await countDuplicateGroups(collection, ['activeUserId'])
      assert.equal(result.duplicateGroups, 1)
      assert.equal(result.affectedDocuments, 2)
    })
  } finally {
    await mongoose.connection.db.dropDatabase()
    await mongoose.disconnect()
  }
})
