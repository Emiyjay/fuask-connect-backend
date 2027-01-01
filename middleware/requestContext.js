const { randomUUID } = require('node:crypto')

function requestContext(req, res, next) {
  const correlationId = randomUUID()
  req.correlationId = correlationId
  res.setHeader('X-Correlation-ID', correlationId)

  const json = res.json.bind(res)
  res.json = body => {
    if (res.statusCode >= 400) {
      if (res.statusCode >= 500) {
        body = {
          success: false,
          error: 'An internal error occurred. Please try again later.',
          correlationId
        }
      } else if (body && typeof body === 'object' && !Array.isArray(body)) {
        body = { ...body, correlationId }
      } else {
        body = { success: false, error: 'Request failed.', correlationId }
      }
    }
    return json(body)
  }
  next()
}

function errorHandler(error, req, res, _next) {
  const correlationId = req.correlationId || 'unavailable'
  console.error('Unhandled request error', {
    correlationId,
    message: error && error.message ? error.message : 'Unknown error',
    stack: error && error.stack ? error.stack : undefined
  })
  if (res.headersSent) return res.end()
  return res.status(500).json({
    success: false,
    error: 'An internal error occurred. Please try again later.',
    correlationId
  })
}

module.exports = { requestContext, errorHandler }
