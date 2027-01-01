const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const express = require('express')
const mongoose = require('mongoose')

const currentUserId = new mongoose.Types.ObjectId('507f1f77bcf86cd799439011')
const targetUserId = new mongoose.Types.ObjectId('507f1f77bcf86cd799439012')
let createError

const User = {
  findById() {
    return { select: async () => ({ _id: targetUserId }) }
  }
}
const Block = {
  findOne: async () => null,
  create: async () => { throw createError }
}
const Message = {}
const Report = {}
const auth = { protect(req, res, next) { req.user = { _id: currentUserId, role: 'student' }; next() } }
const connectionAccess = { canMessage: async () => true }
const push = { sendPushNotification() {} }
const publicKey = { isValidNaClPublicKey: () => true }
const registerKey = { registerPublicKey: async () => true }
const media = { isValidEncryptedMediaEnvelope: () => true, MAX_MEDIA_BYTES: 3 * 1024 * 1024 }
const MediaAttachment = {}

function replaceModule(path, exports) {
  const resolved = require.resolve(path)
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports }
}

replaceModule('../models/Message', Message)
replaceModule('../models/User', User)
replaceModule('../models/Report', Report)
replaceModule('../models/Block', Block)
replaceModule('../middleware/auth', auth)
replaceModule('../utils/sendPush', push)
replaceModule('../utils/validatePublicKey', publicKey)
replaceModule('../utils/registerPublicKey', registerKey)
replaceModule('../utils/connectionAccess', connectionAccess)
replaceModule('../utils/validateMediaEnvelope', media)
replaceModule('../models/MediaAttachment', MediaAttachment)

const messagesRouter = require('../routes/messages')
const app = express()
app.use(express.json())
app.use('/messages', messagesRouter)

let server
let baseUrl

test.before(async () => {
  server = http.createServer(app)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  baseUrl = 'http://127.0.0.1:' + server.address().port
})

test.after(async () => {
  if (server) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
})

test('block route returns conflict when concurrent requests hit the unique block index', async () => {
  const duplicate = new Error('duplicate block pair')
  duplicate.code = 11000
  createError = duplicate

  const response = await fetch(baseUrl + '/messages/' + targetUserId + '/block', { method: 'POST' })
  const body = await response.json()

  assert.equal(response.status, 409)
  assert.equal(body.success, false)
  assert.equal(body.error, 'Already blocked')
})
