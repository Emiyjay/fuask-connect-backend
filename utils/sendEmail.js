const { Resend } = require('resend')
const nodemailer = require('nodemailer')

function getRecipientDomain(email) {
  const [, domain] = String(email).split('@')
  return domain || 'unknown'
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character])
}

function getEmailProvider() {
  const configuredProvider = String(process.env.EMAIL_PROVIDER || '').trim().toLowerCase()
  const smtpConfigured = Boolean(
    process.env.EMAIL_HOST &&
    process.env.EMAIL_USER &&
    process.env.EMAIL_PASS
  )

  if (configuredProvider === 'smtp' || configuredProvider === 'resend') {
    return configuredProvider
  }

  return smtpConfigured ? 'smtp' : 'resend'
}

async function sendOTPEmail(toEmail, otp, displayName) {
  const provider = getEmailProvider()
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 480px; margin: auto; color: #172033;">
      <h2>Hi ${escapeHtml(displayName)},</h2>
      <p>Your FUASK Connect verification code is:</p>
      <h1 style="letter-spacing: 4px;">${escapeHtml(otp)}</h1>
      <p>This code expires in 10 minutes. If you did not request it, you can ignore this email.</p>
    </div>
  `

  if (provider === 'smtp') {
    if (!process.env.EMAIL_HOST || !process.env.EMAIL_USER || !process.env.EMAIL_PASS) {
      throw new Error('SMTP email is selected but EMAIL_HOST, EMAIL_USER, or EMAIL_PASS is missing')
    }

    const port = Number(process.env.EMAIL_PORT || 587)
    const secure = process.env.EMAIL_SECURE
      ? String(process.env.EMAIL_SECURE).toLowerCase() === 'true'
      : port === 465

    const transporter = nodemailer.createTransport({
      host: process.env.EMAIL_HOST,
      port,
      secure,
      auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASS
      }
    })

    try {
      const info = await transporter.sendMail({
        from: process.env.EMAIL_FROM || `FUASK Connect <${process.env.EMAIL_USER}>`,
        to: toEmail,
        subject: 'Verify your FUASK Connect account',
        text: `Hi ${displayName}, your FUASK Connect verification code is ${otp}. It expires in 10 minutes.`,
        html
      })

      console.info('OTP email accepted by SMTP server', {
        provider: 'smtp',
        recipientDomain: getRecipientDomain(toEmail),
        messageId: info.messageId || null
      })
      return info
    } catch (error) {
      console.error('OTP email delivery through SMTP failed', {
        provider: 'smtp',
        recipientDomain: getRecipientDomain(toEmail),
        code: error.code || null,
        responseCode: error.responseCode || null,
        message: error.message || 'Unknown SMTP error'
      })
      throw new Error('OTP email delivery failed')
    }
  }

  if (provider !== 'resend') {
    throw new Error('EMAIL_PROVIDER must be either smtp or resend')
  }

  if (!process.env.RESEND_API_KEY) {
    throw new Error('Resend is selected but RESEND_API_KEY is not configured')
  }

  const resend = new Resend(process.env.RESEND_API_KEY)
  const { data, error } = await resend.emails.send({
    from: process.env.RESEND_FROM_EMAIL || 'FUASK Connect <onboarding@resend.dev>',
    to: toEmail,
    subject: 'Verify your FUASK Connect account',
    html,
    text: `Hi ${displayName}, your FUASK Connect verification code is ${otp}. It expires in 10 minutes.`
  })

  if (error) {
    console.error('OTP email delivery through Resend failed', {
      provider: 'resend',
      recipientDomain: getRecipientDomain(toEmail),
      statusCode: error.statusCode || null,
      name: error.name || null,
      message: error.message || 'Unknown Resend error'
    })
    throw new Error('OTP email delivery failed')
  }

  console.info('OTP email accepted by Resend', {
    provider: 'resend',
    recipientDomain: getRecipientDomain(toEmail),
    messageId: data?.id || null
  })

  return data
}

module.exports = { sendOTPEmail }
