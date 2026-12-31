const multer = require('multer')
const axios = require('axios')
const cloudinary = require('../config/cloudinary')

const memoryUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
})

const SIGNATURES = {
  pdf: [0x25, 0x50, 0x44, 0x46],
  jpg: [0xFF, 0xD8, 0xFF],
  png: [0x89, 0x50, 0x4E, 0x47],
  gif87a: [0x47, 0x49, 0x46, 0x38, 0x37, 0x61],
  gif89a: [0x47, 0x49, 0x46, 0x38, 0x39, 0x61],
  webp: [0x52, 0x49, 0x46, 0x46]
}

const NON_IMAGE_SIGNATURES = {
  zipBased: [0x50, 0x4B, 0x03, 0x04],
  oleBased: [0xD0, 0xCF, 0x11, 0xE0]
}

function matchesSignature(buffer, signature) {
  return signature.every((byte, i) => buffer[i] === byte)
}

function isImageFile(buffer) {
  if (!buffer || buffer.length < 12) return false
  if (matchesSignature(buffer, SIGNATURES.webp)) {
    return buffer.toString('ascii', 8, 12) === 'WEBP'
  }
  return Object.entries(SIGNATURES)
    .filter(([name]) => name !== 'webp')
    .some(([, signature]) => matchesSignature(buffer, signature))
}

function isAllowedFile(buffer) {
  return isImageFile(buffer) || Object.values(NON_IMAGE_SIGNATURES).some(sig => matchesSignature(buffer, sig)) ||
    matchesSignature(buffer, [0x25, 0x50, 0x44, 0x46])
}

async function verifyImageDelivery(url) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    throw new Error('Image provider returned an invalid URL')
  }
  if (parsed.protocol !== 'https:' || !(parsed.hostname === 'cloudinary.com' || parsed.hostname.endsWith('.cloudinary.com'))) {
    throw new Error('Image provider returned an untrusted image URL')
  }

  const response = await axios.head(url, {
    timeout: 7000,
    maxRedirects: 0,
    validateStatus: () => true
  })
  const contentType = response.headers['content-type'] || ''
  if (response.status < 200 || response.status >= 300 || !contentType.toLowerCase().startsWith('image/')) {
    throw new Error('Uploaded image is not publicly accessible')
  }
}

function validateFileContent(req, res, next, options = {}) {
  if (!req.file) return next()
  if (options.imagesOnly ? !isImageFile(req.file.buffer) : !isAllowedFile(req.file.buffer)) {
    return res.status(400).json({
      success: false,
      error: options.imagesOnly ? 'Only valid JPG, PNG, GIF, or WebP images are accepted' : 'File content does not match an allowed type'
    })
  }
  next()
}

function validateMultipleFileContent(req, res, next) {
  if (!req.files || req.files.length === 0) return next()
  if (req.files.some(file => !isAllowedFile(file.buffer))) {
    return res.status(400).json({ success: false, error: 'One or more files do not match an allowed type' })
  }
  next()
}

function uploadToCloudinary(folder, options = {}) {
  return (req, res, next) => {
    if (!req.file) return next()
    const isImage = isImageFile(req.file.buffer)
    const stream = cloudinary.uploader.upload_stream(
      { folder, resource_type: isImage ? 'image' : 'auto' },
      async (error, result) => {
        if (error) {
          console.error('Cloudinary upload failed:', error.message || error)
          return res.status(502).json({ success: false, error: 'Image/file upload provider is unavailable. Please try again.' })
        }
        try {
          if (!result?.secure_url || (isImage && result.resource_type !== 'image')) {
            throw new Error('Upload provider returned incomplete image metadata')
          }
          if (isImage) await verifyImageDelivery(result.secure_url)
          req.file.path = result.secure_url
          req.file.cloudinaryPublicId = result.public_id
          next()
        } catch (verificationError) {
          console.error('Uploaded image verification failed:', verificationError.message || verificationError)
          return res.status(502).json({ success: false, error: 'The uploaded image could not be verified as accessible. Please choose another image.' })
        }
      }
    )
    stream.end(req.file.buffer)
  }
}

function uploadMultipleToCloudinary(folder) {
  return async (req, res, next) => {
    if (!req.files || req.files.length === 0) return next()
    try {
      const uploads = await Promise.all(req.files.map(file => new Promise((resolve, reject) => {
        const isImage = isImageFile(file.buffer)
        const stream = cloudinary.uploader.upload_stream(
          { folder, resource_type: isImage ? 'image' : 'auto' },
          async (error, result) => {
            if (error) return reject(error)
            try {
              if (!result?.secure_url || (isImage && result.resource_type !== 'image')) {
                throw new Error('Upload provider returned incomplete file metadata')
              }
              if (isImage) await verifyImageDelivery(result.secure_url)
              resolve({ url: result.secure_url, type: file.mimetype, publicId: result.public_id })
            } catch (verificationError) {
              reject(verificationError)
            }
          }
        )
        stream.end(file.buffer)
      })))
      req.uploadedFiles = uploads
      next()
    } catch (error) {
      console.error('Upload verification failed:', error.message || error)
      res.status(502).json({ success: false, error: 'One or more uploaded files could not be verified as accessible.' })
    }
  }
}

function uploadField(fieldName, folder, options = {}) {
  const middleware = [
    memoryUpload.single(fieldName),
    (req, res, next) => validateFileContent(req, res, next, options)
  ]

  // Multipart fields are available only after Multer has parsed the request.
  // Run resource-specific authorization before sending bytes to Cloudinary.
  if (typeof options.beforeUpload === 'function') {
    middleware.push(options.beforeUpload)
  }

  middleware.push(uploadToCloudinary(folder, options))
  return middleware
}

function uploadFields(fieldName, folder, maxCount = 5) {
  return [memoryUpload.array(fieldName, maxCount), validateMultipleFileContent, uploadMultipleToCloudinary(folder)]
}

module.exports = { uploadField, uploadFields, isImageFile, verifyImageDelivery }
