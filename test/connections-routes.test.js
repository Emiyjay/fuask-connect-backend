const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const express = require('express')
const mongoose = require('mongoose')

const state = {
  user: { _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439011'), role: 'student', isVerified: true },
  pending: null,
  existing: null,
  statusConnection: null,
  recipient: null,
  created: null,
  discoveredUsers: [],
  connectedUsers: [],
  connectionLinks: [],
  incomingRequests: [],
  outgoingRequests: [],
  userFindFilters: [],
  relations: [],
  relationFilters: [],
  blocks: [],
  blocked: false,
  updateFilter: null,
  updateCalls: 0
}

function queryResult(value) {
  return {
    select() { return this },
    populate() { return this },
    sort() { return this },
    limit(value) { state.discoveryLimit = value; return this },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject) }
  }
}
const User = {
  findOne() {
    return { select: async () => state.recipient }
  },
  find(filter) {
    state.userFindFilters.push(filter)
    if (filter?._id?.$in) return queryResult(state.connectedUsers)
    state.discoveryFilter = filter
    return queryResult(state.discoveredUsers)
  }
}
const Connection = {
  find(filter) {
    state.relationFilter = filter
    state.relationFilters.push(filter)
    if (filter?.status === 'accepted' && filter?.$or) return queryResult(state.connectionLinks)
    if (filter?.status === 'pending' && filter?.recipientId) return queryResult(state.incomingRequests)
    if (filter?.status === 'pending' && filter?.requesterId) return queryResult(state.outgoingRequests)
    return queryResult(state.relations)
  },
  findOne(filter) {
    return {
      select: async () => filter?.pairKey ? state.statusConnection : state.pending,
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
    if (filter.status === 'pending' && state.pending) {
      return { _id: state.pending._id, status: update.$set.status }
    }
    if (filter.status?.$in?.includes(state.existing?.status)) {
      return { ...state.existing, ...update.$set }
    }
    if (filter.status === 'accepted' && filter.pairKey) {
      return { _id: state.existing?._id || new mongoose.Types.ObjectId('507f1f77bcf86cd799439026'), ...update.$set }
    }
    return null
  }
}
const Block = {
  async exists() {
    return state.blocked ? { _id: 'block' } : null
  },
  find(filter) {
    state.blockFilter = filter
    return queryResult(state.blocks)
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
  state.statusConnection = null
  state.recipient = { _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439012') }
  state.created = null
  state.discoveredUsers = []
  state.connectedUsers = []
  state.connectionLinks = []
  state.incomingRequests = []
  state.outgoingRequests = []
  state.userFindFilters = []
  state.relations = []
  state.relationFilters = []
  state.blocks = []
  state.discoveryFilter = null
  state.discoveryLimit = null
  state.relationFilter = null
  state.blockFilter = null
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

test('discovery only queries active verified student accounts and searches display names', async () => {
  const peerId = new mongoose.Types.ObjectId('507f1f77bcf86cd799439016')
  state.discoveredUsers = [{
    _id: peerId,
    displayName: 'Ada Student',
    role: 'student',
    department: 'Cybersecurity',
    faculty: 'Computing',
    level: '200'
  }]
  const response = await request('/connections/discover?q=Ada')
  assert.equal(response.status, 200)
  assert.equal(response.body.count, 1)
  assert.equal(response.body.data[0].displayName, 'Ada Student')
  assert.equal(response.body.data[0].connectionStatus, 'none')
  assert.equal(String(state.discoveryFilter._id.$ne), String(state.user._id))
  assert.equal(state.discoveryFilter.accountStatus, 'active')
  assert.equal(state.discoveryFilter.isVerified, true)
  assert.equal(state.discoveryFilter.role, 'student')
  assert.equal(state.discoveryFilter.displayName instanceof RegExp, true)
  assert.equal(state.discoveryFilter.matriculationNumber, undefined)
})

test('discovery hides blocked relationships by returning unavailable status', async () => {
  const peerId = new mongoose.Types.ObjectId('507f1f77bcf86cd799439017')
  state.discoveredUsers = [{
    _id: peerId,
    displayName: 'Blocked Student',
    role: 'student'
  }]
  state.blocks = [{ blockerId: state.user._id, blockedUserId: peerId }]
  const response = await request('/connections/discover')
  assert.equal(response.status, 200)
  assert.equal(response.body.data[0].connectionStatus, 'unavailable')
  assert.equal(state.blockFilter.$or.length, 2)
})

test('request creation rejects an already accepted connection', async () => {
  state.existing = {
    _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439018'),
    requesterId: state.user._id,
    status: 'accepted'
  }
  const response = await request('/connections/requests/' + state.recipient._id, { method: 'POST' })
  assert.equal(response.status, 409)
  assert.match(response.body.error, /already connected/i)
  assert.equal(state.created, null)
  assert.equal(state.updateCalls, 0)
})

test('request creation tells the recipient to respond to an incoming pending request', async () => {
  state.existing = {
    _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439019'),
    requesterId: state.recipient._id,
    status: 'pending'
  }
  const response = await request('/connections/requests/' + state.recipient._id, { method: 'POST' })
  assert.equal(response.status, 409)
  assert.match(response.body.error, /already sent you a request/i)
  assert.equal(state.created, null)
})

test('request creation atomically reopens a declined connection', async () => {
  state.existing = {
    _id: new mongoose.Types.ObjectId('507f1f77bcf86cd79943901a'),
    requesterId: state.recipient._id,
    recipientId: state.user._id,
    status: 'declined'
  }
  const response = await request('/connections/requests/' + state.recipient._id, { method: 'POST' })
  assert.equal(response.status, 201)
  assert.equal(response.body.data.status, 'pending')
  assert.equal(state.updateCalls, 1)
  assert.deepEqual(state.updateFilter.status, { $in: ['declined', 'cancelled', 'removed'] })
  assert.equal(String(state.updateFilter._id), String(state.existing._id))
})

test('request creation converts a duplicate-key race into conflict', async () => {
  const original = Connection.create
  Connection.create = async () => {
    const error = new Error('duplicate pair key')
    error.code = 11000
    throw error
  }
  try {
    const response = await request('/connections/requests/' + state.recipient._id, { method: 'POST' })
    assert.equal(response.status, 409)
    assert.match(response.body.error, /already exists/i)
  } finally {
    Connection.create = original
  }
})

test('discovery rejects search terms longer than 60 characters before querying users', async () => {
  const response = await request('/connections/discover?q=' + 'a'.repeat(61))
  assert.equal(response.status, 400)
  assert.equal(state.discoveryFilter, null)
})

test('discovery clamps requested result limits to the supported maximum of 40', async () => {
  const response = await request('/connections/discover?limit=500')
  assert.equal(response.status, 200)
  assert.equal(state.discoveryLimit, 40)
})

test('discovery clamps zero or invalid result limits to the default of 20', async () => {
  const response = await request('/connections/discover?limit=0')
  assert.equal(response.status, 200)
  assert.equal(state.discoveryLimit, 20)
})

test('connection listing queries accepted relationships involving the current user only', async () => {
  const peerId = new mongoose.Types.ObjectId('507f1f77bcf86cd799439020')
  state.connectionLinks = [{
    _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439021'),
    requesterId: state.user._id,
    recipientId: peerId,
    respondedAt: new Date('2026-12-30T10:00:00Z')
  }]
  state.connectedUsers = [{
    _id: peerId,
    displayName: 'Connected Student',
    role: 'student',
    department: 'Cybersecurity'
  }]
  const response = await request('/connections')
  assert.equal(response.status, 200)
  assert.equal(response.body.count, 1)
  assert.equal(response.body.data[0].user.displayName, 'Connected Student')
  assert.equal(state.relationFilter.status, 'accepted')
  assert.deepEqual(state.relationFilter.$or, [
    { requesterId: state.user._id },
    { recipientId: state.user._id }
  ])
})

test('connection listing restricts peer accounts to active verified students', async () => {
  state.connectionLinks = [{
    _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439022'),
    requesterId: state.user._id,
    recipientId: new mongoose.Types.ObjectId('507f1f77bcf86cd799439023')
  }]
  const peerId = state.connectionLinks[0].recipientId
  state.connectedUsers = [{
    _id: peerId,
    displayName: 'Eligible Peer',
    role: 'student'
  }]
  const response = await request('/connections')
  assert.equal(response.status, 200)
  const peerFilter = state.userFindFilters.find(filter => filter?._id?.$in)
  assert.ok(peerFilter)
  assert.deepEqual(peerFilter._id.$in, [peerId])
  assert.equal(peerFilter.accountStatus, 'active')
  assert.equal(peerFilter.isVerified, true)
  assert.equal(peerFilter.role, 'student')
})

test('connection listing excludes peers blocked in either direction', async () => {
  const peerId = new mongoose.Types.ObjectId('507f1f77bcf86cd799439024')
  state.connectionLinks = [{
    _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439025'),
    requesterId: state.user._id,
    recipientId: peerId
  }]
  state.connectedUsers = [{
    _id: peerId,
    displayName: 'Blocked Peer',
    role: 'student'
  }]
  state.blocks = [{ blockerId: peerId, blockedUserId: state.user._id }]
  const response = await request('/connections')
  assert.equal(response.status, 200)
  assert.equal(response.body.count, 0)
  assert.deepEqual(response.body.data, [])
  assert.equal(state.blockFilter.$or.length, 2)
})

test('connection status reports sent and received pending requests relative to the current user', async () => {
  const peerId = new mongoose.Types.ObjectId('507f1f77bcf86cd799439027')
  state.statusConnection = {
    requesterId: state.user._id,
    status: 'pending'
  }
  const sent = await request('/connections/status/' + peerId)
  assert.equal(sent.status, 200)
  assert.equal(sent.body.data.status, 'sent')

  state.statusConnection = {
    requesterId: peerId,
    status: 'pending'
  }
  const received = await request('/connections/status/' + peerId)
  assert.equal(received.status, 200)
  assert.equal(received.body.data.status, 'received')
})

test('connection status returns unavailable when either account has blocked the other', async () => {
  const peerId = new mongoose.Types.ObjectId('507f1f77bcf86cd799439028')
  state.statusConnection = { requesterId: state.user._id, status: 'accepted' }
  state.blocked = true
  const response = await request('/connections/status/' + peerId)
  assert.equal(response.status, 200)
  assert.equal(response.body.data.status, 'unavailable')
})

test('connection status rejects malformed peer IDs before database access', async () => {
  const response = await request('/connections/status/not-an-object-id')
  assert.equal(response.status, 400)
  assert.equal(state.statusConnection, null)
})

test('connection removal only targets an accepted relationship identified by the symmetric pair key', async () => {
  const peerId = new mongoose.Types.ObjectId('507f1f77bcf86cd799439029')
  const response = await request('/connections/' + peerId, { method: 'DELETE' })
  assert.equal(response.status, 200)
  assert.equal(response.body.message, 'Connection removed')
  assert.equal(state.updateFilter.pairKey, access.pairKeyFor(state.user._id, peerId))
  assert.equal(state.updateFilter.status, 'accepted')
})

test('connection removal rejects malformed peer IDs without updating', async () => {
  const response = await request('/connections/not-an-object-id', { method: 'DELETE' })
  assert.equal(response.status, 400)
  assert.equal(state.updateCalls, 0)
})

test('connection removal returns not found when no accepted relationship exists', async () => {
  const original = Connection.findOneAndUpdate
  Connection.findOneAndUpdate = async filter => {
    state.updateCalls += 1
    state.updateFilter = filter
    return null
  }
  try {
    const peerId = new mongoose.Types.ObjectId('507f1f77bcf86cd79943902a')
    const response = await request('/connections/' + peerId, { method: 'DELETE' })
    assert.equal(response.status, 404)
    assert.equal(state.updateFilter.status, 'accepted')
  } finally {
    Connection.findOneAndUpdate = original
  }
})

test('request listing separates incoming and outgoing pending requests with public user fields', async () => {
  const incomingPeer = {
    _id: new mongoose.Types.ObjectId('507f1f77bcf86cd79943902b'),
    displayName: 'Incoming Student',
    role: 'student',
    department: 'Cybersecurity'
  }
  const outgoingPeer = {
    _id: new mongoose.Types.ObjectId('507f1f77bcf86cd79943902c'),
    displayName: 'Outgoing Student',
    role: 'student',
    faculty: 'Computing'
  }
  state.incomingRequests = [{
    _id: new mongoose.Types.ObjectId('507f1f77bcf86cd79943902d'),
    requesterId: incomingPeer,
    createdAt: new Date('2026-12-31T08:00:00Z')
  }]
  state.outgoingRequests = [{
    _id: new mongoose.Types.ObjectId('507f1f77bcf86cd79943902e'),
    recipientId: outgoingPeer,
    createdAt: new Date('2026-12-31T09:00:00Z')
  }]
  const response = await request('/connections/requests')
  assert.equal(response.status, 200)
  assert.equal(response.body.data.incoming.length, 1)
  assert.equal(response.body.data.outgoing.length, 1)
  assert.equal(response.body.data.incoming[0].user.displayName, 'Incoming Student')
  assert.equal(response.body.data.outgoing[0].user.displayName, 'Outgoing Student')
  assert.ok(state.relationFilters.some(filter => String(filter.recipientId) === String(state.user._id) && filter.status === 'pending'))
  assert.ok(state.relationFilters.some(filter => String(filter.requesterId) === String(state.user._id) && filter.status === 'pending'))
})

test('request listing omits pending records whose populated peer account is unavailable', async () => {
  state.incomingRequests = [{
    _id: new mongoose.Types.ObjectId('507f1f77bcf86cd79943902f'),
    requesterId: null,
    createdAt: new Date()
  }]
  state.outgoingRequests = [{
    _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439030'),
    recipientId: null,
    createdAt: new Date()
  }]
  const response = await request('/connections/requests')
  assert.equal(response.status, 200)
  assert.deepEqual(response.body.data.incoming, [])
  assert.deepEqual(response.body.data.outgoing, [])
})

test('concurrent acceptance allows only one pending-to-accepted transition', async () => {
  const original = Connection.findOneAndUpdate
  let transitioned = false
  Connection.findOneAndUpdate = async filter => {
    state.updateCalls += 1
    state.updateFilter = filter
    if (filter.status !== 'pending' || transitioned) return null
    transitioned = true
    return { _id: state.pending._id, status: 'accepted' }
  }
  try {
    const path = '/connections/requests/' + state.pending._id + '/accept'
    const [first, second] = await Promise.all([
      request(path, { method: 'POST' }),
      request(path, { method: 'POST' })
    ])
    assert.deepEqual([first.status, second.status].sort(), [200, 409])
    assert.equal(state.updateCalls, 2)
    assert.equal(state.updateFilter.status, 'pending')
  } finally {
    Connection.findOneAndUpdate = original
  }
})
