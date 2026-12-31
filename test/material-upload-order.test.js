const test = require('node:test')
const assert = require('node:assert/strict')
const { uploadField } = require('../middleware/upload')

test('uploadField runs resource authorization after multipart parsing and before Cloudinary', () => {
  const observed = []
  const authorize = (req, res, next) => {
    observed.push(req.body.groupId)
    next()
  }

  const pipeline = uploadField('file', 'fuask-connect/materials', {
    beforeUpload: authorize
  })

  // Multer and content validation must precede authorization. Cloudinary must
  // follow it, so denied requests never create remote files.
  assert.equal(pipeline.length, 4)

  const req = {
    body: { groupId: '507f1f77bcf86cd799439011' },
    file: null
  }
  let authorizationPassed = false
  pipeline[2](req, {}, () => { authorizationPassed = true })

  assert.deepEqual(observed, ['507f1f77bcf86cd799439011'])
  assert.equal(authorizationPassed, true)

  let cloudinaryStageReached = false
  pipeline[3](req, {}, () => { cloudinaryStageReached = true })
  assert.equal(cloudinaryStageReached, true)
})

test('a denied resource authorization stops the upload pipeline before Cloudinary', () => {
  let cloudinaryStageReached = false
  const authorize = (req, res, next) => {
    res.status(403).json({ success: false, error: 'Forbidden' })
  }
  const pipeline = uploadField('file', 'fuask-connect/materials', {
    beforeUpload: authorize
  })
  const response = {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code
      return this
    },
    json(body) {
      this.body = body
      return this
    }
  }
  const req = { body: { scope: 'cohort' }, file: null }

  pipeline[2](req, response, () => {
    pipeline[3](req, response, () => { cloudinaryStageReached = true })
  })

  assert.equal(response.statusCode, 403)
  assert.equal(cloudinaryStageReached, false)
})
