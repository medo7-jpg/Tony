import 'dotenv/config'
import { signCdnPath } from './mediaSigning.js'
import { isValidBunnyVideoUrl } from './bunnyUrlPolicy.js'
import { getBunnyStorageEndpoint, isAllowedUploadContentType } from './uploadSecurityPolicy.js'

const BUNNY_API_KEY    = process.env.BUNNY_API_KEY!
const BUNNY_ZONE       = process.env.BUNNY_STORAGE_ZONE!
const BUNNY_HOST       = process.env.BUNNY_STORAGE_HOST || 'storage.bunnycdn.com'
const BUNNY_CDN_URL    = process.env.BUNNY_CDN_URL!       // https://yourzone.b-cdn.net

// ─────────────────────────────────────────────
// Upload any file buffer to Bunny.net storage
// Returns the public CDN URL
// ─────────────────────────────────────────────
export async function uploadToBunny(
  buffer: Buffer,
  remotePath: string,  // e.g. "videos/abc123.mp4" or "receipts/pay123.jpg"
  contentType = 'application/octet-stream'
): Promise<string> {
  const url = getBunnyStorageEndpoint(BUNNY_HOST, BUNNY_ZONE, remotePath)
  let cdnIsHttps = false
  try { cdnIsHttps = new URL(BUNNY_CDN_URL).protocol === 'https:' } catch { /* invalid configuration */ }
  if (!BUNNY_API_KEY || !url || !cdnIsHttps || !isAllowedUploadContentType(contentType)) {
    throw new Error('Bunny upload configuration or upload parameters are invalid')
  }

  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      AccessKey:      BUNNY_API_KEY,
      'Content-Type': contentType,
    },
    body: buffer as unknown as BodyInit,
  })

  if (!res.ok) {
    throw new Error(`Bunny upload failed with upstream status ${res.status}`)
  }

  return `${BUNNY_CDN_URL}/${remotePath}`
}


// Stream large uploads directly to Bunny Storage without buffering the whole file.
export async function uploadStreamToBunny(
  stream: ReadableStream<Uint8Array>,
  remotePath: string,
  contentLength: number,
  contentType = 'application/octet-stream'
): Promise<string> {
  if (!Number.isSafeInteger(contentLength) || contentLength <= 0) {
    throw new Error('Invalid upload content length')
  }
  const url = getBunnyStorageEndpoint(BUNNY_HOST, BUNNY_ZONE, remotePath)
  let cdnIsHttps = false
  try { cdnIsHttps = new URL(BUNNY_CDN_URL).protocol === 'https:' } catch { /* invalid configuration */ }
  if (!BUNNY_API_KEY || !url || !cdnIsHttps || !isAllowedUploadContentType(contentType)) {
    throw new Error('Bunny upload configuration or upload parameters are invalid')
  }
  const init = {
    method: 'PUT',
    headers: {
      AccessKey: BUNNY_API_KEY,
      'Content-Type': contentType,
      'Content-Length': String(contentLength),
    },
    body: stream as unknown as BodyInit,
    duplex: 'half',
  } as RequestInit & { duplex: 'half' }
  const res = await fetch(url, init)
  if (!res.ok) {
    throw new Error(`Bunny upload failed with upstream status ${res.status}`)
  }
  return `${BUNNY_CDN_URL}/${remotePath}`
}

// ─────────────────────────────────────────────
// Delete a file from Bunny.net storage
// ─────────────────────────────────────────────
export async function deleteFromBunny(remotePath: string): Promise<void> {
  const url = getBunnyStorageEndpoint(BUNNY_HOST, BUNNY_ZONE, remotePath)
  if (!BUNNY_API_KEY || !url) throw new Error('Bunny delete configuration or path is invalid')

  const res = await fetch(url, {
    method: 'DELETE',
    headers: { AccessKey: BUNNY_API_KEY },
  })
  if (!res.ok && res.status !== 404) throw new Error(`Bunny delete failed with upstream status ${res.status}`)
}

// ─────────────────────────────────────────────
// Generate a signed URL for secure video streaming
// الفيديو مش هيشتغل من غير token صح
// ─────────────────────────────────────────────
export function getSecureVideoUrl(bunnyUrl: string, _userId: string, ttlSeconds = 60 * 60): string | null {
  const securityKey = process.env.BUNNY_CDN_TOKEN_KEY
  const allowedCdn = process.env.BUNNY_CDN_URL
  // Fail closed unless the operator explicitly confirms token auth is enabled on the Pull Zone.
  if (!securityKey || !allowedCdn || process.env.BUNNY_CDN_TOKEN_AUTH_ENABLED !== 'true') return null
  if (!isValidBunnyVideoUrl(bunnyUrl, allowedCdn)) {
    throw new Error('Video URL is not a valid file in the configured Bunny CDN video path')
  }

  // Bunny Advanced Token Authentication signs a path, not a user identity.
  // The returned URL is therefore a bearer URL until expiry; never log or persist it.
  const target = new URL(bunnyUrl)
  const safeTtl = Math.max(20 * 60, Math.min(3 * 60 * 60, Math.floor(ttlSeconds)))
  return signCdnPath(target.origin, target.pathname, securityKey, safeTtl)
}

// ─────────────────────────────────────────────
// Upload receipt image (payment proof)
// ─────────────────────────────────────────────
export async function uploadReceipt(
  buffer: Buffer,
  paymentId: string,
  ext: string
): Promise<string> {
  return uploadToBunny(buffer, `receipts/${paymentId}.${ext}`, `image/${ext}`)
}

// ─────────────────────────────────────────────
// Upload audio (Q&A questions/replies)
// ─────────────────────────────────────────────
export async function uploadAudio(
  buffer: Buffer,
  filename: string
): Promise<string> {
  return uploadToBunny(buffer, `audio/${filename}`, 'audio/webm')
}
