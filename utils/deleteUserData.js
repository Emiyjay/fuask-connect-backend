const mongoose = require('mongoose')
const cloudinary = require('../config/cloudinary')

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
  const [businesses, lostItems, materials, timetableDocs, posts] = await Promise.all([
    Business.find({ submittedBy: userId }).select('imageUrl').lean(),
    LostFoundItem.find({ reporterId: userId }).select('imageUrl').lean(),
    Material.find({ uploaderId: userId }).select('fileUrl').lean(),
    TimetableDocument.find({ uploadedBy: userId }).select('fileUrl').lean(),
    Post.find({ authorId: userId }).select('media.url').lean()
  ])
  return [
    ...businesses.map(item => item.imageUrl),
    ...lostItems.map(item => item.imageUrl),
    ...materials.map(item => item.fileUrl),
    ...timetableDocs.map(item => item.fileUrl),
    ...posts.flatMap(item => (item.media || []).map(media => media.url))
  ].filter(Boolean)
}

async function deleteUserData(userId) {
  const id = new mongoose.Types.ObjectId(userId)
  const uploadedUrls = await collectUploadedAssetUrls(id)
  const postIds = await Post.find({ authorId: id }).distinct('_id')

  const session = await mongoose.startSession()
  try {
    await session.withTransaction(async () => {
        Comment.deleteMany({ $or: [{ authorId: id }, { postId: { $in: postIds } }] }).session(session),
        Post.deleteMany({ authorId: id }).session(session),
        Message.deleteMany({ $or: [{ senderId: id }, { receiverId: id }] }).session(session),
        Notification.deleteMany({ recipient: id }).session(session),
        Report.deleteMany({ $or: [{ reporterId: id }, { reportedUserid: id }, { reviewedBy: id }] }).session(session),
        GroupMembership.deleteMany({ userId: id }).session(session),
        Follow.deleteMany({ $or: [{ followerId: id }, { followingId: id }] }).session(session),
        Block.deleteMany({ $or: [{ blockerId: id }, { blockedUserId: id }] }).session(session),
        LostFoundItem.deleteMany({ reporterId: id }).session(session),
        Business.deleteMany({ submittedBy: id }).session(session),
        Material.deleteMany({ uploaderId: id }).session(session),
        TimetableDocument.deleteMany({ uploadedBy: id }).session(session),
        Timetable.deleteMany({ createdBy: id }).session(session),
        ExamSchedule.deleteMany({ createdBy: id }).session(session),
        Announcement.deleteMany({ createdBy: id }).session(session),
        AuditLog.deleteMany({ actor: id }).session(session),
        Group.updateMany({ createdBy: id }, { $set: { createdBy: null } }).session(session),
      await Comment.deleteMany({ $or: [{ authorId: id }, { postId: { $in: postIds } }] }).session(session)
      await Post.deleteMany({ authorId: id }).session(session)
      await Message.deleteMany({ $or: [{ senderId: id }, { receiverId: id }] }).session(session)
      await Notification.deleteMany({ recipient: id }).session(session)
      await Report.deleteMany({ $or: [{ reporterId: id }, { reportedUserid: id }, { reviewedBy: id }] }).session(session)
      await GroupMembership.deleteMany({ userId: id }).session(session)
      await Follow.deleteMany({ $or: [{ followerId: id }, { followingId: id }] }).session(session)
      await Block.deleteMany({ $or: [{ blockerId: id }, { blockedUserId: id }] }).session(session)
      await LostFoundItem.deleteMany({ reporterId: id }).session(session)
      await Business.deleteMany({ submittedBy: id }).session(session)
      await Material.deleteMany({ uploaderId: id }).session(session)
      await TimetableDocument.deleteMany({ uploadedBy: id }).session(session)
      await Timetable.deleteMany({ createdBy: id }).session(session)
      await ExamSchedule.deleteMany({ createdBy: id }).session(session)
      await Announcement.deleteMany({ createdBy: id }).session(session)
      await AuditLog.deleteMany({ actor: id }).session(session)
      await Group.updateMany({ createdBy: id }, { $set: { createdBy: null } }).session(session)
      await User.deleteOne({ _id: id }).session(session)
    })
  } finally {
    await session.endSession()
  }

  const assets = [...new Map(uploadedUrls.map(cloudinaryAsset).filter(Boolean).map(asset => [asset.resourceType + ':' + asset.publicId, asset])).values()]
  const cleanupResults = await Promise.allSettled(assets.map(asset =>
    cloudinary.uploader.destroy(asset.publicId, { resource_type: asset.resourceType })
  ))
  const failedAssetCleanup = cleanupResults.filter(result => result.status === 'rejected').length

  return { deleted: true, uploadedAssetsFound: assets.length, failedAssetCleanup }
}

module.exports = { deleteUserData }
