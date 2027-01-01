const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')

const User = require('../models/User')
const Business = require('../models/Business')
const NotificationOutbox = require('../models/NotificationOutbox')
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
  let outboxEvent
  try {
    target = await User.create(student())
    other = await User.create(student({
      matricNumber: 'FUAS/TEST/CYB/26/' + suffix.slice(0, 4),
      email: 'other@account-deletion-' + suffix + '.invalid',
      displayName: 'Other Test User'
    }))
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
    const verifiedBusiness = await Business.create({
      submittedBy: other._id,
      verifiedBy: target._id,
      name: 'Retained test business ' + suffix,
      description: 'Business record retained after verifier account deletion.',
      location: 'FUASK test campus',
      contactPhone: '08000000000',
      status: 'approved'
    })

    const result = await deleteUserData(target._id)
    assert.equal(result.deleted, true)
    assert.equal(await User.exists({ _id: target._id }), null)
    assert.equal(await Post.exists({ _id: targetPost._id }), null)
    assert.equal(await NotificationOutbox.exists({ _id: outboxEvent._id }), null)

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
      otherPost ? Post.deleteOne({ _id: otherPost._id }) : Promise.resolve(),
      Business.deleteMany({ name: 'Retained test business ' + suffix }),
      NotificationOutbox.deleteMany({ eventKey: 'deletion-test:' + suffix }),
      Promise.resolve()
    ])
    await mongoose.disconnect()
  }
})
