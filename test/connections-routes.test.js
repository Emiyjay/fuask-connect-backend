const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const express = require('express')
const mongoose = require('mongoose')

const state = {
  user: { _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439011'), role: 'student', isVerified: true },
  pending: null,
  existing: null,
  recipient: null,
  created: null,
  blocked: false,
  updateFilter: null,
  updateCalls: 0
}

const User = {
  findOne() {
    return { select: async () => state.recipient }
  }
}
const Connection = {
  findOne() {
    return {
      select: async () => state.pending,
      then(resolve, reject) {
        return Promise.resolve(state.existing).then(resolve, reject)
      }
    }
  },
  async create(data) {
    state.created = { ...data, _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439014') }
    return state.created
  },
  async findOneAndUpdate(filter, update, options) {
    state.updateCalls += 1
    state.updateFilter = filter
    return state.pending && filter.status === 'pending'
      ? { _id: state.pending._id, status: update.$set.status }
      : null
  }
}
const Block = {
  async exists() {
    return state.blocked ? { _id: 'block' } : null
  }
}
const auth = {
  protect(req, res, next) {
    req.user = state.user
    next()
  }
}
const access = {
  pairKeyFor: (a, b) => [String(a), String(b)].sort().join(':'),
  isBlockedEitherWay: async () => state.blocked
}

function replaceModule(path, exports) {
  const resolved = require.resolve(path)
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports }
}

replaceModule('../models/User', User)
replaceModule('../models/Connection', Connection)
replaceModule('../models/Block', Block)
replaceModule('../middleware/auth', auth)
replaceModule('../utils/connectionAccess', access)

const connectionsRouter = require('../routes/connections')
const app = express()
app.use(express.json())
app.use('/connections', connectionsRouter)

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

test.beforeEach(() => {
  state.user = { _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439011'), role: 'student', isVerified: true }
  state.pending = {
    _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439013'),
    requesterId: new mongoose.Types.ObjectId('507f1f77bcf86cd799439012'),
    recipientId: state.user._id
  }
  state.existing = null
  state.recipient = { _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439012') }
  state.created = null
  state.blocked = false
  state.updateFilter = null
  state.updateCalls = 0
})

async function request(path, options = {}) {
  const response = await fetch(baseUrl + path, options)
  return { status: response.status, body: await response.json() }
}

test('connection routes reject non-student and unverified accounts before handlers', async () => {
  state.user = { ...state.user, role: 'lecturer', isVerified: true }
  const roleResponse = await request('/connections/requests')
  assert.equal(roleResponse.status, 403)
  assert.equal(roleResponse.body.error, 'Verified student accounts only')

  state.user = { ...state.user, role: 'student', isVerified: false }
  const verificationResponse = await request('/connections/requests')
  assert.equal(verificationResponse.status, 403)
})

test('request creation rejects malformed recipient IDs before database access', async () => {
  const response = await request('/connections/requests/not-an-object-id', { method: 'POST' })
  assert.equal(response.status, 400)
  assert.equal(state.updateCalls, 0)
})

test('request creation rejects self-connection attempts before database access', async () => {
  const response = await request('/connections/requests/' + state.user._id, { method: 'POST' })
  assert.equal(response.status, 400)
  assert.equal(state.updateCalls, 0)
})

test('accept rejects malformed request IDs without querying or updating', async () => {
  const response = await request('/connections/requests/not-an-object-id/accept', { method: 'POST' })
  assert.equal(response.status, 400)
  assert.equal(state.updateCalls, 0)
})

test('accept refuses a blocked relationship before changing pending state', async () => {
  state.blocked = true
  const response = await request('/connections/requests/' + state.pending._id + '/accept', { method: 'POST' })
  assert.equal(response.status, 403)
  assert.equal(state.updateCalls, 0)
})

test('accept scopes lookup to the recipient and pending status, then conditionally updates pending only', async () => {
  const response = await request('/connections/requests/' + state.pending._id + '/accept', { method: 'POST' })
  assert.equal(response.status, 200)
  assert.equal(response.body.data.status, 'accepted')
  assert.equal(state.updateCalls, 1)
  assert.equal(String(state.updateFilter._id), String(state.pending._id))
  assert.equal(String(state.updateFilter.recipientId), String(state.user._id))
  assert.equal(state.updateFilter.status, 'pending')
})

test('decline is restricted to the intended recipient and pending requests', async () => {
  const response = await request('/connections/requests/' + state.pending._id + '/decline', { method: 'POST' })
  assert.equal(response.status, 200)
  assert.equal(response.body.data.status, 'declined')
  assert.equal(String(state.updateFilter.recipientId), String(state.user._id))
  assert.equal(state.updateFilter.status, 'pending')
  assert.equal(state.updateFilter.requesterId, undefined)
})

test('cancel is restricted to the original requester and pending requests', async () => {
  state.user = { ...state.user, _id: state.pending.requesterId }
  const response = await request('/connections/requests/' + state.pending._id, { method: 'DELETE' })
  assert.equal(response.status, 200)
  assert.equal(response.body.data.status, 'cancelled')
  assert.equal(String(state.updateFilter.requesterId), String(state.user._id))
  assert.equal(state.updateFilter.status, 'pending')
  assert.equal(state.updateFilter.recipientId, undefined)
})

test('decline rejects a malformed request ID without updating', async () => {
  const response = await request('/connections/requests/invalid/decline', { method: 'POST' })
  assert.equal(response.status, 400)
  assert.equal(state.updateCalls, 0)
})

test('accept returns conflict when the pending request changes before the atomic update', async () => {
  const original = Connection.findOneAndUpdate
  Connection.findOneAndUpdate = async filter => {
    state.updateCalls += 1
    state.updateFilter = filter
    return null
  }
  try {
    const response = await request('/connections/requests/' + state.pending._id + '/accept', { method: 'POST' })
    assert.equal(response.status, 409)
    assert.equal(state.updateCalls, 1)
  } finally {
    Connection.findOneAndUpdate = original
  }
})

test('request creation sends a pending request to an active verified student', async () => {
  const response = await request('/connections/requests/' + state.recipient._id, { method: 'POST' })
  assert.equal(response.status, 201)
  assert.equal(response.body.data.status, 'pending')
  assert.equal(String(state.created.requesterId), String(state.user._id))
  assert.equal(String(state.created.recipientId), String(state.recipient._id))
  assert.equal(state.created.pairKey, access.pairKeyFor(state.user._id, state.recipient._id))
})

test('request creation rejects recipients who are not active verified students', async () => {
  state.recipient = null
  const response = await request('/connections/requests/507f1f77bcf86cd799439012', { method: 'POST' })
  assert.equal(response.status, 404)
  assert.equal(state.created, null)
})

test('request creation refuses either-direction blocks before creating a connection', async () => {
  state.blocked = true
  const response = await request('/connections/requests/' + state.recipient._id, { method: 'POST' })
  assert.equal(response.status, 403)
  assert.equal(state.created, null)
})

test('request creation rejects an existing pending request without creating a duplicate', async () => {
  state.existing = {
    _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439015'),
    requesterId: state.user._id,
    status: 'pending'
  }
  const response = await request('/connections/requests/' + state.recipient._id, { method: 'POST' })
  assert.equal(response.status, 409)
  assert.equal(state.created, null)
})
