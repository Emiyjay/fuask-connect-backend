const { domainToASCII } = require('node:url')

function validateEmail(value) {
  if (typeof value !== 'string') return false
  const email = value.trim()
  if (!email || email.length > 254 || /[\s\u0000-\u001F\u007F]/.test(email)) return false

  const at = email.lastIndexOf('@')
  if (at <= 0 || at !== email.indexOf('@') || at > 64 || at === email.length - 1) return false

  const local = email.slice(0, at)
  const rawDomain = email.slice(at + 1)
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false
  if (!/^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+$/.test(local)) return false

  const domain = domainToASCII(rawDomain)
  if (!domain || domain.length > 253 || !domain.includes('.') || domain.endsWith('.')) return false
  const labels = domain.split('.')
  if (labels.some(label => !label || label.length > 63 || !/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label))) return false
  return /^[A-Za-z]{2,63}$/.test(labels[labels.length - 1])
}

module.exports = validateEmail
