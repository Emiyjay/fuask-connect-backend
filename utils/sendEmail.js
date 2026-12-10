
const nodemailer = require('nodemailer')

let transporter

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[char])
}

function getTransporter() {
  if (
    process.env.EMAIL_PROVIDER &&
    process.env.EMAIL_PROVIDER !== 'smtp'
  ) {
    throw new Error(
      'Unsupported email provider. Configure EMAIL_PROVIDER=smtp'
    )
  }

  const user = process.env.EMAIL_USER
  const pass = process.env.EMAIL_PASS

  if (!user || !pass) {
    throw new Error(
      'Gmail SMTP is not configured. Check EMAIL_USER and EMAIL_PASS.'
    )
  }

  if (!transporter) {
    const port = Number(process.env.EMAIL_PORT || 465)

    transporter = nodemailer.createTransport({
      host: process.env.EMAIL_HOST || 'smtp.gmail.com',
      port,
      secure: process.env.EMAIL_SECURE
        ? process.env.EMAIL_SECURE === 'true'
        : port === 465,
      auth: {
        user,
        pass
      },
      connectionTimeout: 15000,
      greetingTimeout: 10000,
      socketTimeout: 20000
    })
  }

  return transporter
}

async function sendOTPEmail(toEmail, otp, displayName) {
  const mailer = getTransporter()
  const user = process.env.EMAIL_USER

  const safeName = escapeHtml(displayName || 'Student')
  const safeOtp = escapeHtml(otp)

  try {
    const info = await mailer.sendMail({
      from: process.env.EMAIL_FROM || `FUASK Connect <${user}>`,
      to: toEmail,
      subject: 'Verify your FUASK Connect account',

      text: `Hi ${displayName || 'Student'}, your FUASK Connect verification code is ${otp}. It expires in 10 minutes.`,

      html: `
        <div style="font-family: Arial, sans-serif; max-width: 480px; margin: auto; padding: 24px;">
          <h2>Hi ${safeName},</h2>
          <p>Your FUASK Connect verification code is:</p>
          <h1 style="letter-spacing: 4px;">${safeOtp}</h1>
          <p>This code expires in 10 minutes. If you did not request it, please ignore this email.</p>
          <p>FUASK Connect</p>
        </div>
      `
    })

    console.info('OTP email accepted by Gmail SMTP', {
      messageId: info.messageId || null
    })

    return info
  } catch (error) {
    console.error('OTP email delivery failed', {
      error: error.message || error.name || 'Unknown SMTP error'
    })

    throw new Error('OTP email delivery failed')
  }
}

module.exports = { sendOTPEmail }
