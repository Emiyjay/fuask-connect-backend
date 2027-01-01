const test = require('node:test')
const assert = require('node:assert/strict')
const { cloudinaryAsset } = require('../utils/cloudinaryAsset')

test('cloudinaryAsset extracts the versioned public ID for profile image cleanup', () => {
  assert.deepEqual(
    cloudinaryAsset('https://res.cloudinary.com/example/image/upload/v1735689600/fuask-connect/profile-photos/avatar.jpg'),
    { publicId: 'fuask-connect/profile-photos/avatar', resourceType: 'image' }
  )
})

test('cloudinaryAsset rejects non-Cloudinary and malformed URLs', () => {
  assert.equal(cloudinaryAsset('https://evil.example/image/upload/v1234/avatar.jpg'), null)
  assert.equal(cloudinaryAsset('not-a-url'), null)
})
