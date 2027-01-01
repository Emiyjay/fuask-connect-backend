function cloudinaryAsset(url) {
  if (typeof url !== 'string') return null
  try {
    const parsed = new URL(url)
    if (!(parsed.hostname === 'cloudinary.com' || parsed.hostname.endsWith('.cloudinary.com'))) return null
    const match = parsed.pathname.match(/\\/(image|raw|video)\\/upload\\/(.+)$/)
    if (!match) return null
    const parts = match[2].split('/')
    const versionIndex = parts.findIndex(part => /^v\\d+$/.test(part))
    if (versionIndex < 0 || versionIndex === parts.length - 1) return null
    let publicId = parts.slice(versionIndex + 1).join('/')
    if (match[1] === 'image') publicId = publicId.replace(/\\.[^.]+$/, '')
    return { publicId, resourceType: match[1] }
  } catch {
    return null
  }
}

module.exports = { cloudinaryAsset }
