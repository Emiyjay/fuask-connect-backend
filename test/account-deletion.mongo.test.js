const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')

const User = require('../models/User')
const Business = require('../models/Business')
const AuditLog = require('../models/AuditLog')
const Connection = require('../models/Connection')
const MediaAttachment = require('../models/MediaAttachment')
const { pairKeyFor } = require('../utils/connectionAccess')
const NotificationOutbox = require('../models/NotificationOutbox')
const CloudinaryCleanupOutbox = require('../models/CloudinaryCleanupOutbox')
const Group = require('../models/Group')
const Post = require('../models/Post')
const { deleteUserData } = require('../utils/deleteUserData')

const uri = process.env.MONGODB_TEST_URI
const suffix = new mongoose.Types.ObjectId().toString()
const emailPattern = new RegExp('@account-deletion-' + suffix + '\\.invalid$')

function student(overrides = {}) {
  return {
    matricNumber: 'FUAS/TEST/CYB/26/' + suffix.slice(-4),
    email: 'target@account-deletion-' + suffix + '.invalid',
    passwordHash: 'not-a-real-password-hash',
    displayName: 'Deletion Test User',
    department: 'Cyber Security',
    faculty: 'Faculty of Computing',
    facultyCode: 'CPC',
    deptCode: 'CYB',
    role: 'student',
    accountStatus: 'active',
    ...overrides
  }
}

test('account deletion removes authored content and references retained by other users', {
  skip: !uri && 'MONGODB_TEST_URI is not configured'
}, async () => {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000, retryWrites: false })
  let target
  let other
  let group
  let otherPost
  let targetPost
  let targetBusiness
  let connection
  let attachment
  let outboxEvent
  let actorAudit
  let targetAudit
  try {
    target = await User.create(student())
    other = await User.create(student({
      matricNumber: 'FUAS/TEST/CYB/26/' + suffix.slice(0, 4),
      email: 'other@account-deletion-' + suffix + '.invalid',
      displayName: 'Other Test User'
    }))
    connection = await Connection.create({
      requesterId: target._id,
      recipientId: other._id,
      pairKey: pairKeyFor(target._id, other._id),
      status: 'accepted',
      respondedAt: new Date()
    })
    attachment = await MediaAttachment.create({
      senderId: target._id,
      receiverId: other._id,
      ciphertext: Buffer.alloc(17, 1).toString('base64'),
      nonce: Buffer.alloc(24, 2).toString('base64'),
      senderCiphertext: Buffer.alloc(17, 3).toString('base64'),
      senderNonce: Buffer.alloc(24, 4).toString('base64'),
      fileName: 'privacy-test.png',
      mimeType: 'image/png',
      fileSize: 1,
      mediaKind: 'image'
    })
    group = await Group.create({ type: 'club', name: 'Deletion Test ' + suffix })
    targetPost = await Post.create({
      groupId: group._id,
      authorId: target._id,
      content: 'Post authored by account being deleted'
    })
    otherPost = await Post.create({
      groupId: group._id,
      authorId: other._id,
      content: 'Post authored by another account',
      likes: [target._id, other._id]
    })
    outboxEvent = await NotificationOutbox.create({
      eventKey: 'deletion-test:' + suffix,
      type: 'announcement',
      payload: { _id: new mongoose.Types.ObjectId(), createdBy: target._id, title: 'Test announcement' }
    })
    targetBusiness = await Business.create({
      submittedBy: target._id,
      name: 'Deleted account business ' + suffix,
      description: 'Uploaded asset cleanup test.',
      location: 'FUASK test campus',
      contactPhone: '08000000001',
      imageUrl: 'https://res.cloudinary.com/fuask/image/upload/v1234567890/deletion-test/' + suffix + '.jpg',
      status: 'pending'
    })
    const verifiedBusiness = await Business.create({
      submittedBy: other._id,
      verifiedBy: target._id,
      name: 'Retained test business ' + suffix,
      description: 'Business record retained after verifier account deletion.',
      location: 'FUASK test campus',
      contactPhone: '08000000000',
      status: 'approved'
    })

    actorAudit = await AuditLog.create({
      actor: target._id,
      action: 'deletion-test-actor-' + suffix,
      targetType: 'User',
      targetId: other._id,
      metadata: { private: 'remove with actor' },
      ipAddress: '192.0.2.10'
    })
    targetAudit = await AuditLog.create({
      actor: other._id,
      action: 'deletion-test-target-' + suffix,
      targetType: 'User',
      targetId: target._id,
      metadata: { retain: 'unrelated actor metadata' },
      ipAddress: '192.0.2.11'
    })

    const result = await deleteUserData(target._id)
    assert.equal(result.deleted, true)
    assert.equal(await User.exists({ _id: target._id }), null)
    assert.equal(await Post.exists({ _id: targetPost._id }), null)
    assert.equal(await NotificationOutbox.exists({ _id: outboxEvent._id }), null)
    assert.equal(await Connection.exists({ _id: connection._id }), null)
    assert.equal(await MediaAttachment.exists({ _id: attachment._id }), null)
    const cleanupJob = await CloudinaryCleanupOutbox.findOne({ assetKey: 'image:deletion-test/' + suffix }).lean()
    assert.ok(cleanupJob)
    assert.equal(cleanupJob.publicId, 'deletion-test/' + suffix)
    assert.equal(cleanupJob.resourceType, 'image')
    assert.equal(cleanupJob.status, 'pending')

    const anonymisedActorLog = await AuditLog.findById(actorAudit._id).lean()
    assert.equal(anonymisedActorLog.actor, null)
    assert.equal(anonymisedActorLog.targetId.toString(), other._id.toString())
    assert.deepEqual(anonymisedActorLog.metadata, {})
    assert.equal(anonymisedActorLog.ipAddress, null)
    const retainedTargetLog = await AuditLog.findById(targetAudit._id).lean()
    assert.equal(retainedTargetLog.actor.toString(), other._id.toString())
    assert.equal(retainedTargetLog.targetId, null)
    assert.deepEqual(retainedTargetLog.metadata, { retain: 'unrelated actor metadata' })
    assert.equal(retainedTargetLog.ipAddress, '192.0.2.11')

    const retainedPost = await Post.findById(otherPost._id).lean()
    assert.deepEqual(
      retainedPost.likes.map(id => id.toString()),
      [other._id.toString()]
    )
    const retainedBusiness = await Business.findById(verifiedBusiness._id).lean()
    assert.equal(retainedBusiness.verifiedBy, null)
    assert.equal(retainedBusiness.submittedBy.toString(), other._id.toString())
  } finally {
    const targetId = target?._id
    const otherId = other?._id
    await Promise.all([
      targetId ? User.deleteOne({ _id: targetId }) : Promise.resolve(),
      otherId ? User.deleteOne({ _id: otherId }) : Promise.resolve(),
      group ? Group.deleteOne({ _id: group._id }) : Promise.resolve(),
      targetPost ? Post.deleteOne({ _id: targetPost._id }) : Promise.resolve(),
      targetBusiness ? Business.deleteOne({ _id: targetBusiness._id }) : Promise.resolve(),
      connection ? Connection.deleteOne({ _id: connection._id }) : Promise.resolve(),
      attachment ? MediaAttachment.deleteOne({ _id: attachment._id }) : Promise.resolve(),
      otherPost ? Post.deleteOne({ _id: otherPost._id }) : Promise.resolve(),
      Business.deleteMany({ name: 'Retained test business ' + suffix }),
      CloudinaryCleanupOutbox.deleteMany({ assetKey: 'image:deletion-test/' + suffix }),
      NotificationOutbox.deleteMany({ eventKey: 'deletion-test:' + suffix }),
      AuditLog.deleteMany({ action: { $in: ['deletion-test-actor-' + suffix, 'deletion-test-target-' + suffix] } }),
      Promise.resolve()
    ])
    await mongoose.disconnect()
  }
})
