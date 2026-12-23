const test = require('node:test')
const assert = require('node:assert/strict')
const axios = require('axios')
const { isImageFile, verifyImageDelivery } = require('../middleware/upload')

test('image validation checks actual file signatures, not file names', () => {
  assert.equal(isImageFile(Buffer.from([0xFF, 0xD8, 0xFF, 0x00, 1, 2, 3, 4, 5, 6, 7, 8])), true)
  assert.equal(isImageFile(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0])), true)
  assert.equal(isImageFile(Buffer.from('GIF89a123456')), true)
  assert.equal(isImageFile(Buffer.from('RIFF1234WEBP')), true)
  assert.equal(isImageFile(Buffer.from('%PDF-1.7')), false)
  assert.equal(isImageFile(Buffer.from('not an image')), false)
})

test('image delivery verification rejects untrusted or insecure URLs', async () => {
  await assert.rejects(verifyImageDelivery('http://res.cloudinary.com/demo/image/upload/a.jpg'))
  await assert.rejects(verifyImageDelivery('https://example.com/a.jpg'))
  await assert.rejects(verifyImageDelivery('not-a-url'))
})

test('image delivery verification rejects an inaccessible image URL', async () => {
  const originalHead = axios.head
  axios.head = async () => ({ status: 404, headers: { 'content-type': 'text/html' } })
  try {
    await assert.rejects(verifyImageDelivery('https://res.cloudinary.com/demo/image/upload/a.jpg'), /not publicly accessible/)
  } finally {
    axios.head = originalHead
  }
})
