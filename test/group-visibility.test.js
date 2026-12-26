const test = require('node:test')
const assert = require('node:assert/strict')
const express = require('express')
const http = require('node:http')

const AUTH_PATH = require.resolve('../middleware/auth')
const GROUP_PATH = require.resolve('../models/Group')
const MEMBERSHIP_PATH = require.resolve('../models/GroupMembership')
const USER_PATH = require.resolve('../models/User')
const ROUTE_PATH = require.resolve('../routes/groups')

const viewerId = '507f1f77bcf86cd799439011'
const creatorId = '507f1f77bcf86cd799439012'
const groupId = '507f1f77bcf86cd799439013'

async function requestGroup({ isPublic, membership = null, role = 'student', endpoint = '' }) {
  const group = {
    _id: groupId,
    type: 'club',
    name: 'Cyber Security Club',
    isPublic,
    createdBy: creatorId,
    toObject() {
      return { _id: this._id, type: this.type, name: this.name, isPublic: this.isPublic }
    }
  }

  delete require.cache[ROUTE_PATH]
  require.cache[AUTH_PATH] = {
    id: AUTH_PATH,
    filename: AUTH_PATH,
    loaded: true,
    exports: {
      protect(req, res, next) {
        req.user = { _id: viewerId, role }
        next()
      }
    }
  }
  require.cache[GROUP_PATH] = {
    id: GROUP_PATH,
    filename: GROUP_PATH,
    loaded: true,
    exports: { findById: async () => group }
  }
  require.cache[MEMBERSHIP_PATH] = {
    id: MEMBERSHIP_PATH,
    filename: MEMBERSHIP_PATH,
    loaded: true,
    exports: {
      findOne: async () => membership,
      find: () => ({
        populate: async () => membership
          ? [{ userId: { _id: viewerId, displayName: 'Test Student', role: 'student', department: 'Cyber Security', level: '200' }, role: membership.role || 'member' }]
          : []
      })
    }
  }
  require.cache[USER_PATH] = {
    id: USER_PATH,
    filename: USER_PATH,
    loaded: true,
    exports: {}
  }

  const app = express()
  app.use('/api/groups', require('../routes/groups'))
  const server = http.createServer(app)
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })

  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/groups/${groupId}${endpoint}`)
    return { status: response.status, body: await response.json() }
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

test('public clubs remain readable by non-members', async () => {
  for (const endpoint of ['', '/members']) {
    const response = await requestGroup({ isPublic: true, endpoint })
    assert.equal(response.status, 200)
  }
})

test('private clubs deny group details and member rosters to non-members', async () => {
  for (const endpoint of ['', '/members']) {
    const response = await requestGroup({ isPublic: false, endpoint })
    assert.equal(response.status, 403)
    assert.equal(response.body.success, false)
  }
})

test('private clubs remain readable by members', async () => {
  for (const endpoint of ['', '/members']) {
    const response = await requestGroup({
      isPublic: false,
      membership: { role: 'member' },
      endpoint
    })
    assert.equal(response.status, 200)
  }
})

test('super admins can review private club details and rosters', async () => {
  for (const endpoint of ['', '/members']) {
    const response = await requestGroup({
      isPublic: false,
      role: 'super_admin',
      endpoint
    })
    assert.equal(response.status, 200)
  }
})
