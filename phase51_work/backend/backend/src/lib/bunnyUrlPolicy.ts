/** Validate a stored video URL before it is ever signed for student playback. */
export function isValidBunnyVideoUrl(bunnyUrl: string, allowedCdn: string): boolean {
  // Reject encoded paths before URL parsing, which otherwise normalizes some dot segments.
  if (bunnyUrl.includes('%')) return false
  try {
    const target = new URL(bunnyUrl)
    const configured = new URL(allowedCdn)
    return target.protocol === 'https:' && configured.protocol === 'https:' &&
      target.origin === configured.origin && target.username === '' && target.password === '' &&
      target.search === '' && target.hash === '' &&
      /^\/videos\/[A-Za-z0-9._/-]+$/.test(target.pathname) &&
      !target.pathname.includes('//') &&
      !target.pathname.split('/').slice(1).some(part => part === '.' || part === '..' || part === '')
  } catch {
    return false
  }
}
