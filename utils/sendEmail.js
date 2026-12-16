function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[char])
}

async function sendOTPEmail(toEmail, otp, displayName, purpose = 'verification') {
  const apiKey = process.env.RESEND_API_KEY
  const from = process.env.EMAIL_FROM

  if (!apiKey) {
    throw new Error('Resend is not configured: RESEND_API_KEY is missing.')
  }

  if (!from) {
    throw new Error('Email sender is not configured: EMAIL_FROM is missing.')
  }

  if (!toEmail || !otp) {
    throw new Error('Recipient email and OTP are required.')
  }

  const safeName = escapeHtml(displayName || 'Student')
  const safeOtp = escapeHtml(otp)
  const codePurpose = purpose === 'password-reset' ? 'password reset' : 'account verification'

  const emailPayload = {
    from,
    to: [toEmail],
    subject: purpose === 'password-reset'
      ? 'Reset your FUASK Connect password'
      : 'Verify your FUASK Connect account',
    text: `Hi ${displayName || 'Student'}, your FUASK Connect ${codePurpose} code is ${otp}. It expires in 10 minutes.`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 480px; margin: auto; padding: 24px; color: #172033;">
        <h2>Hi ${safeName},</h2>
        <p>Your FUASK Connect ${codePurpose} code is:</p>
        <div style="background: #f3f5f8; padding: 20px; text-align: center; border-radius: 8px;">
          <h1 style="letter-spacing: 6px; margin: 0; color: #172033;">${safeOtp}</h1>
        </div>
        <p>This code expires in 10 minutes.</p>
        <p>If you did not request this code, please ignore this email.</p>
        <p style="margin-top: 28px;">FUASK Connect</p>
        <p style="font-size: 12px; color: #667085;">
          Federal University of Applied Sciences, Kachia
        </p>
      </div>
    `
  }

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(emailPayload)
    })

    const result = await response.json().catch(() => ({}))

    if (!response.ok) {
      console.error('Resend email API rejected the request', {
        status: response.status,
        error: result.message || result.name || 'Unknown Resend API error'
      })

      throw new Error(
        result.message || `Resend API request failed with status ${response.status}`
      )
    }

    console.info('OTP email accepted by Resend', {
      messageId: result.id || null
    })

    return result
  } catch (error) {
    console.error('OTP email delivery failed', {
      error: error.message || 'Unknown email delivery error'
    })

    throw new Error('OTP email delivery failed')
  }
}

module.exports = { sendOTPEmail }
