const dns = require('node:dns')
dns.setDefaultResultOrder('ipv4first')

require('dotenv').config()
const { validateEnv } = require('./config/env')
const runtime = validateEnv()

const express = require('express')
const cors = require('cors')
const helmet = require('helmet')
const rateLimit = require('express-rate-limit')
const connectDB = require('./config/db')
const { startNotificationOutboxWorker } = require('./utils/notificationOutboxWorker')
const { startCloudinaryCleanupWorker } = require('./utils/cloudinaryCleanupWorker')
const sanitizeBody = require('./middleware/sanitize')
const { requestContext, errorHandler } = require('./middleware/requestContext')

const app = express()
app.set('trust proxy', 1)
app.use(requestContext)
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
      upgradeInsecureRequests: runtime.isProduction ? [] : null
    }
  },
  frameguard: { action: 'deny' },
  noSniff: true,
  hsts: { maxAge: 31536000, includeSubDomains: true }
}))
app.use(express.json({ limit: '10mb' }))
app.use(sanitizeBody)

app.use(cors({
  origin: (origin, callback) => {
    // Native clients and server-to-server calls may omit Origin.
    if (!origin || runtime.allowedOrigins.includes(origin)) return callback(null, true)
    return callback(new Error('Origin is not allowed'))
  },
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  // Institution selection is a selector only; tenant middleware still verifies membership.
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Institution-ID'],
  credentials: false
}))

app.use('/health', require('./routes/health'))

const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many requests from this IP' }
})
app.use(globalLimiter)

app.use('/api/auth', require('./routes/auth'))
app.use('/api/admin', require('./routes/admin'))
app.use('/api/academic-registration', require('./routes/academic-registration'))
app.use('/api/announcements', require('./routes/announcements'))
app.use('/api/notifications', require('./routes/notifications'))
app.use('/api/groups', require('./routes/groups'))
app.use('/api/social', require('./routes/social'))
app.use('/api/connections', require('./routes/connections'))
app.use('/api/materials', require('./routes/materials'))
app.use('/api/messages', require('./routes/messages'))
app.use('/api/message-directory', require('./routes/message-directory'))
app.use('/api/student-directory', require('./routes/student-directory'))
app.use('/api/lostfound', require('./routes/lostfound'))
app.use('/api/marketplace', require('./routes/marketplace'))
app.use('/api/posts', require('./routes/posts'))
app.use('/api/timetable', require('./routes/timetable'))
app.use('/api/timetable-admin', require('./routes/timetable-admin'))

app.get('/', (_req, res) => {
  res.json({ success: true, message: 'FUASK Connect Backend Running', version: '1.0.0', university: 'Federal University of Applied Sciences, Kachia' })
})

app.use((_req, res) => res.status(404).json({ success: false, error: 'Route not found' }))
app.use(errorHandler)

async function start() {
  try {
    await connectDB()
    await startNotificationOutboxWorker()
    startCloudinaryCleanupWorker()
    app.listen(runtime.port, () => {
      console.info('FUASK Connect backend started.')
    })
  } catch (error) {
    console.error('Backend startup failed. Check required configuration and service availability.')
    process.exit(1)
  }
}

if (require.main === module) start()

module.exports = app
