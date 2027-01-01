const dns = require('node:dns')
dns.setDefaultResultOrder('ipv4first')

const express = require('express')
const cors = require('cors')
const helmet = require('helmet')
const rateLimit = require('express-rate-limit')
require('dotenv').config()

const connectDB = require('./config/db')
const { startNotificationOutboxWorker } = require('./utils/notificationOutboxWorker')
const sanitizeBody = require('./middleware/sanitize')
const app = express()

app.set('trust proxy', 1)
app.use(helmet())
app.use(express.json({ limit: '10mb' }))
app.use(sanitizeBody)

const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'http://localhost:8081').split(',')
app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin)) callback(null, true)
    else callback(new Error('Not allowed by CORS'))
  }
}))

app.use('/health', require('./routes/health'))

const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests from this IP' }
})
app.use(globalLimiter)

connectDB()
  .then(() => startNotificationOutboxWorker())
  .catch(() => {
    // Avoid logging raw driver/provider errors that may contain connection details.
    console.error('Backend startup failed; inspect server configuration and internal diagnostics.')
    process.exit(1)
  })

app.use('/api/auth', require('./routes/auth'))
app.use('/api/admin', require('./routes/admin'))
app.use('/api/academic-registration', require('./routes/academic-registration'))
app.use('/api/announcements', require('./routes/announcements'))
app.use('/api/notifications', require('./routes/notifications'))
app.use('/api/groups', require('./routes/groups'))
app.use('/api/social', require('./routes/social'))
app.use('/api/materials', require('./routes/materials'))
app.use('/api/messages', require('./routes/messages'))
app.use('/api/message-directory', require('./routes/message-directory'))
app.use('/api/student-directory', require('./routes/student-directory'))
app.use('/api/lostfound', require('./routes/lostfound'))
app.use('/api/marketplace', require('./routes/marketplace'))
app.use('/api/posts', require('./routes/posts'))
app.use('/api/timetable', require('./routes/timetable'))
app.use('/api/timetable-admin', require('./routes/timetable-admin'))

app.get('/', (req, res) => {
  res.json({ success: true, message: 'FUASK Connect Backend Running', version: '1.0.0', university: 'Federal University of Applied Sciences, Kachia' })
})

// Do not reflect request URLs: query strings can contain sensitive parameters.
app.use((req, res) => res.status(404).json({ success: false, error: 'Route not found' }))

const PORT = process.env.PORT || 5000
app.listen(PORT, () => {
  console.log('FUASK Connect backend started.')
  console.log(`Port: ${PORT}`)
})
