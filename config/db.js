const mongoose = require('mongoose')

const connectDB = async () => {
  try {
    const options = process.env.NODE_ENV === 'production' ? { tls: true } : {}
    await mongoose.connect(process.env.MONGODB_URI, options)
    console.info('MongoDB connection established.')
  } catch {
    throw new Error('MongoDB connection failed. Verify the database URL, credentials, TLS and network access.')
  }
}

mongoose.connection.on('disconnected', () => {
  console.warn('MongoDB connection disconnected.')
})

process.on('SIGINT', async () => {
  await mongoose.connection.close()
  console.info('MongoDB connection closed.')
  process.exit(0)
})

module.exports = connectDB
