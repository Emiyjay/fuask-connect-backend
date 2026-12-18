const test = require('node:test')
const assert = require('node:assert/strict')
const { discardUploadedAsset, discardUploadedAssets } = require('../utils/cloudinaryAssets')

test('Cloudinary cleanup ignores files without a persisted asset identifier', async () => {
  let calls = 0
  const deleted = await discardUploadedAsset({ url: 'https://example.test/image.jpg' }, {
    destroy: async () => { calls += 1 }
  })
  assert.equal(deleted, false)
  assert.equal(calls, 0)
})

test('Cloudinary cleanup uses the original public ID and resource type', async () => {
  const calls = []
  const deleted = await discardUploadedAsset({
    publicId: 'fuask-connect/posts/example',
    resourceType: 'video'
  }, {
    destroy: async (...args) => calls.push(args)
  })
  assert.equal(deleted, true)
  assert.deepEqual(calls, [[
    'fuask-connect/posts/example',
    { resource_type: 'video' }
  ]])
})

test('batch cleanup attempts every asset and reports partial failures', async () => {
  const calls = []
  const logger = { error: (...args) => calls.push(['log', ...args]) }
  const result = await discardUploadedAssets([
    { publicId: 'one', resourceType: 'image' },
    { publicId: 'two', resourceType: 'raw' },
    { url: 'https://example.test/no-id' }
  ], {
    destroy: async publicId => {
      calls.push(publicId)
      if (publicId === 'two') throw new Error('provider unavailable')
    },
    logger
  })
  assert.deepEqual(result, { attempted: 2, deleted: 1 })
  assert.deepEqual(calls.map(call => Array.isArray(call) ? call[0] : call), ['one', 'two', 'Cloudinary asset cleanup failed'])
})
