const SAFE_REMOTE_PATH = /^(?:videos|receipts|audio|qa|library)\/[A-Za-z0-9][A-Za-z0-9._/-]{0,240}$/
const ALLOWED_CONTENT_TYPES = new Set([
  'application/octet-stream', 'application/pdf', 'audio/webm', 'audio/ogg',
  'image/jpeg', 'image/png', 'image/webp', 'audio/mpeg', 'audio/mp4', 'audio/wav',
  'video/mp4', 'video/webm', 'video/quicktime',
])

/** Restrict Bunny object keys to known platform namespaces and safe path characters. */
export function isSafeBunnyRemotePath(path: string): boolean {
  if (!SAFE_REMOTE_PATH.test(path) || path.includes('..') || path.includes('//')) return false
  return path.split('/').every(segment => segment.length > 0 && segment !== '.' && segment !== '..')
}

export function isAllowedUploadContentType(contentType: string): boolean {
  return ALLOWED_CONTENT_TYPES.has(contentType.trim().toLowerCase())
}

/** Validate operator-provided Bunny endpoints before using them in outbound requests. */
export function getBunnyStorageEndpoint(host: string, zone: string, remotePath: string): string | null {
  if (!/^[a-zA-Z0-9.-]+$/.test(host) || host.includes('..')) return null
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(zone) || !isSafeBunnyRemotePath(remotePath)) return null
  const url = new URL(`https://${host}/${zone}/${remotePath}`)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null
  return url.toString()
}
