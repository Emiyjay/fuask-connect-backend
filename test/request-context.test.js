const test = require('node:test')
const assert = require('node:assert/strict')
const express = require('express')
const http = require('node:http')
const { requestContext, errorHandler } = require('../middleware/requestContext')

async function request(path) {
  const app = express()
  app.use(requestContext)
  app.get('/failure', (_req, _res, next) => next(new Error('database password and stack must not be exposed')))
  app.use(errorHandler)
  const server = http.createServer(app)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    return await fetch(`http://127.0.0.1:${server.address().port}${path}`)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

test('unhandled errors return a generic message and correlation ID, not internal details', async () => {
  const response = await request('/failure')
  const body = await response.json()
  assert.equal(response.status, 500)
  assert.match(response.headers.get('x-correlation-id'), /^[0-9a-f-]{36}$/i)
  assert.equal(body.correlationId, response.headers.get('x-correlation-id'))
  assert.equal(body.error, 'An internal error occurred. Please try again later.')
  assert.doesNotMatch(JSON.stringify(body), /database password|stack|Error/)
})
