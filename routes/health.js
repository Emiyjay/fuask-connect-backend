const express = require('express')
const mongoose = require('mongoose')

function createHealthRouter({ isDatabaseReady = () => mongoose.connection.readyState === 1 } = {}) {
  const router = express.Router()

  router.get('/live', (_req, res) => {
    res.status(200).json({ success: true, status: 'alive' })
  })

  router.get('/ready', (_req, res) => {
    try {
      if (!isDatabaseReady()) {
        return res.status(503).json({ success: false, status: 'not_ready' })
      }
      return res.status(200).json({ success: true, status: 'ready' })
    } catch {
      return res.status(503).json({ success: false, status: 'not_ready' })
    }
  })

  return router
}

module.exports = createHealthRouter()
module.exports.createHealthRouter = createHealthRouter
