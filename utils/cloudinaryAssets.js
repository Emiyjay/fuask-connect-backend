const cloudinary = require('../config/cloudinary')

async function discardUploadedAsset(file, options = {}) {
  if (!file?.publicId) return false
  const destroy = options.destroy || cloudinary.uploader.destroy
  try {
    await destroy(file.publicId, { resource_type: file.resourceType || 'raw' })
    return true
  } catch (error) {
    const logger = options.logger || console
    logger.error('Cloudinary asset cleanup failed', {
      publicId: file.publicId,
      resourceType: file.resourceType || 'raw',
      message: error.message
    })
    return false
  }
}

async function discardUploadedAssets(files, options = {}) {
  const candidates = Array.isArray(files) ? files : []
  const results = await Promise.all(candidates.map(file => discardUploadedAsset(file, options)))
  return { attempted: candidates.filter(file => file?.publicId).length, deleted: results.filter(Boolean).length }
}

module.exports = { discardUploadedAsset, discardUploadedAssets }
