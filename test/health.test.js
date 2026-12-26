const test = require('node:test')
const assert = require('node:assert/strict')
const express = require('express')
const http = require('node:http')

const { createHealthRouter } = require('../routes/health')

async function withServer(isDatabaseReady, run) {
  const app = express()
  app.use('/health', createHealthRouter({ isDatabaseReady }))
  const server = http.createServer(app)

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })

  try {
    await run(`http://127.0.0.1:${server.address().port}`)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

test('liveness endpoint succeeds without exposing dependency details', async () => {
  await withServer(() => false, async baseUrl => {
    const response = await fetch(`${baseUrl}/health/live`)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { success: true, status: 'alive' })
  })
})

test('readiness endpoint returns 503 while the database is unavailable', async () => {
  await withServer(() => false, async baseUrl => {
    const response = await fetch(`${baseUrl}/health/ready`)
    assert.equal(response.status, 503)
    assert.deepEqual(await response.json(), { success: false, status: 'not_ready' })
  })
})

test('readiness endpoint returns 200 when the database is ready', async () => {
  await withServer(() => true, async baseUrl => {
    const response = await fetch(`${baseUrl}/health/ready`)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { success: true, status: 'ready' })
  })
})

test('readiness endpoint fails closed if its dependency check throws', async () => {
  await withServer(() => {
    throw new Error('internal dependency detail')
  }, async baseUrl => {
    const response = await fetch(`${baseUrl}/health/ready`)
    assert.equal(response.status, 503)
    assert.deepEqual(await response.json(), { success: false, status: 'not_ready' })
  })
})
