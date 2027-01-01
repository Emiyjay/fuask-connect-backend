const mongoose = require('mongoose')

const User = require('../models/User')
const Announcement = require('../models/Announcement')
const AuditLog = require('../models/AuditLog')
const Block = require('../models/Block')
const Business = require('../models/Business')
const Comment = require('../models/Comment')
const ExamSchedule = require('../models/ExamSchedule')
const Follow = require('../models/Follow')
const Group = require('../models/Group')
const GroupMembership = require('../models/GroupMembership')
const LostFoundItem = require('../models/LostFoundItem')
const Material = require('../models/Material')
const Message = require('../models/Message')
const Notification = require('../models/Notification')
const NotificationOutbox = require('../models/NotificationOutbox')
const CloudinaryCleanupOutbox = require('../models/CloudinaryCleanupOutbox')
const Post = require('../models/Post')
const Report = require('../models/Report')
const Timetable = require('../models/Timetable')
const TimetableDocument = require('../models/TimetableDocument')

function cloudinaryAsset(url) {
  if (typeof url !== 'string') return null
  try {
    const parsed = new URL(url)
    if (!(parsed.hostname === 'cloudinary.com' || parsed.hostname.endsWith('.cloudinary.com'))) return null
    const match = parsed.pathname.match(/\/(image|raw|video)\/upload\/(.+)$/)
    if (!match) return null
    const parts = match[2].split('/')
    const versionIndex = parts.findIndex(part => /^v\d+$/.test(part))
    if (versionIndex < 0 || versionIndex === parts.length - 1) return null
    let publicId = parts.slice(versionIndex + 1).join('/')
    if (match[1] === 'image') publicId = publicId.replace(/\.[^.]+$/, '')
    return { publicId, resourceType: match[1] }
  } catch {
    return null
  }
}

async function collectUploadedAssetUrls(userId) {
  const [user, businesses, lostItems, materials, posts] = await Promise.all([
    User.findById(userId).select('profileImageUrl').lean(),
    Business.find({ submittedBy: userId }).select('imageUrl').lean(),
    LostFoundItem.find({ reporterId: userId }).select('imageUrl').lean(),
    Material.find({ uploaderId: userId }).select('fileUrl').lean(),
    Post.find({ authorId: userId }).select('media.url').lean()
  ])
  return [
    user?.profileImageUrl,
    ...businesses.map(item => item.imageUrl),
    ...lostItems.map(item => item.imageUrl),
    ...materials.map(item => item.fileUrl),
    ...posts.flatMap(item => (item.media || []).map(media => media.url))
  ].filter(Boolean)
}

async function deleteUserData(userId) {
  const id = new mongoose.Types.ObjectId(userId)
  const uploadedUrls = await collectUploadedAssetUrls(id)
  const assets = [...new Map(
    uploadedUrls
      .map(cloudinaryAsset)
      .filter(Boolean)
      .map(asset => [asset.resourceType + ':' + asset.publicId, asset])
  ).values()]
  const unresolvedAssetUrls = uploadedUrls.filter(url => !cloudinaryAsset(url)).length
  const session = await mongoose.startSession()

  try {
    await session.withTransaction(async () => {
      // Persist cleanup work in the same transaction as account deletion. A crash
      // after commit cannot lose the Cloudinary asset identifiers.
      if (assets.length) {
        await CloudinaryCleanupOutbox.bulkWrite(
          assets.map(asset => ({
            updateOne: {
              filter: { assetKey: asset.resourceType + ':' + asset.publicId },
              update: {
                $setOnInsert: {
                  assetKey: asset.resourceType + ':' + asset.publicId,
                  publicId: asset.publicId,
                  resourceType: asset.resourceType,
                  status: 'pending',
                  attempts: 0,
                  maxAttempts: 8,
                  nextAttemptAt: new Date()
                }
              },
              upsert: true
            }
          })),
          { session }
        )
      }
      const postIds = await Post.find({ authorId: id }).distinct('_id').session(session)
      await Comment.deleteMany({ $or: [{ authorId: id }, { postId: { $in: postIds } }] }).session(session)
      await Post.deleteMany({ authorId: id }).session(session)
      // Remove the deleted account from reactions on posts owned by other users.
      await Post.updateMany({ likes: id }, { $pull: { likes: id } }).session(session)
      await Message.deleteMany({ $or: [{ senderId: id }, { receiverId: id }] }).session(session)
      await Notification.deleteMany({ recipient: id }).session(session)
      // Pending announcement jobs retain a snapshot of the creator reference.
      await NotificationOutbox.deleteMany({ 'payload.createdBy': id }).session(session)
      await Report.deleteMany({ $or: [{ reporterId: id }, { reportedUserid: id }, { reviewedBy: id }] }).session(session)
      await GroupMembership.deleteMany({ userId: id }).session(session)
      await Follow.deleteMany({ $or: [{ followerId: id }, { followingId: id }] }).session(session)
      await Block.deleteMany({ $or: [{ blockerId: id }, { blockedUserId: id }] }).session(session)
      await LostFoundItem.deleteMany({ reporterId: id }).session(session)
      await Business.deleteMany({ submittedBy: id }).session(session)
      // Preserve businesses verified by this account without retaining its user reference.
      await Business.updateMany({ verifiedBy: id }, { $set: { verifiedBy: null } }).session(session)
      await Material.deleteMany({ uploaderId: id }).session(session)
      await TimetableDocument.updateMany({ uploadedBy: id }, { $set: { uploadedBy: null } }).session(session)
      await Timetable.updateMany({ createdBy: id }, { $set: { createdBy: null } }).session(session)
      await ExamSchedule.updateMany({ createdBy: id }, { $set: { createdBy: null } }).session(session)
      await Announcement.updateMany({ createdBy: id }, { $set: { createdBy: null } }).session(session)
      // Clear personal actor data without erasing unrelated target references.
      await AuditLog.updateMany(
        { actor: id },
        { $set: { actor: null, metadata: {}, ipAddress: null } }
      ).session(session)
      await AuditLog.updateMany(
        { targetId: id },
        { $set: { targetId: null } }
      ).session(session)
      await Group.updateMany({ createdBy: id }, { $set: { createdBy: null } }).session(session)
      await User.deleteOne({ _id: id }).session(session)
    })
  } finally {
    await session.endSession()
  }

  return {
    deleted: true,
    uploadedAssetsFound: assets.length,
    queuedAssetCleanup: assets.length,
    unresolvedAssetUrls
  }
}

module.exports = { deleteUserData, cloudinaryAsset }
