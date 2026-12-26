const test = require('node:test')
const assert = require('node:assert/strict')
const express = require('express')
const { createNotificationRouter } = require('../routes/notifications')
async function withServer(app, run) {
  const server = app.listen(0)
  await new Promise(resolve => server.once('listening', resolve))
  const address = server.address()
  try { await run(`http://127.0.0.1:${address.port}`) }
  finally { server.closeAllConnections?.(); await new Promise(resolve => server.close(resolve)) }
}
function makeApp(model, userId = 'student-A') {
  const app = express()
  app.use(express.json())
  app.use('/notifications', createNotificationRouter({ NotificationModel: model, protectMiddleware: (req, res, next) => { req.user = { _id: userId }; next() } }))
  return app
}
test('notification inbox query is scoped to authenticated recipient', async () => {
  let captured
  const model = { find(filter) { captured = filter; return { select() { return this }, sort() { return this }, limit() { return this }, lean: async () => [] } } }
  await withServer(makeApp(model), async base => { const response = await fetch(base + '/notifications'); assert.equal(response.status, 200); assert.equal(captured.recipient, 'student-A') })
})
test('unread count and mark-all-read are scoped to authenticated recipient', async () => {
  const calls = []
  const model = { countDocuments: async filter => { calls.push(filter); return 2 }, updateMany: async filter => { calls.push(filter); return { modifiedCount: 2 } } }
  await withServer(makeApp(model), async base => {
    const count = await fetch(base + '/notifications/unread-count')
    assert.deepEqual(await count.json(), { success: true, count: 2 })
    const mark = await fetch(base + '/notifications/read-all', { method: 'PATCH' })
    assert.deepEqual(await mark.json(), { success: true, modifiedCount: 2 })
    assert.equal(calls[0].recipient, 'student-A'); assert.equal(calls[1].recipient, 'student-A')
  })
})
test('mark-one-read cannot update another student\'s notification', async () => {
  let captured
  const model = { findOneAndUpdate(filter) { captured = filter; return { select: async () => null } } }
  await withServer(makeApp(model), async base => {
    const response = await fetch(base + '/notifications/507f1f77bcf86cd799439011/read', { method: 'PATCH' })
    assert.equal(response.status, 404); assert.equal(captured.recipient, 'student-A'); assert.equal(captured._id, '507f1f77bcf86cd799439011')
  })
})
