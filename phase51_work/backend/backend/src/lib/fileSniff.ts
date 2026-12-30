/**
 * Detects a file's real type from its first bytes. Client-declared MIME types and
 * file names are attacker-controlled, so storage paths/extensions are derived from this.
 */
export type SniffedType =
  | { mime: 'image/jpeg'; ext: 'jpg'; kind: 'image' }
  | { mime: 'image/png'; ext: 'png'; kind: 'image' }
  | { mime: 'image/webp'; ext: 'webp'; kind: 'image' }
  | { mime: 'application/pdf'; ext: 'pdf'; kind: 'pdf' }
  | { mime: 'audio/webm'; ext: 'webm'; kind: 'audio' }
  | { mime: 'audio/ogg'; ext: 'ogg'; kind: 'audio' }
  | { mime: 'audio/wav'; ext: 'wav'; kind: 'audio' }
  | { mime: 'audio/mpeg'; ext: 'mp3'; kind: 'audio' }
  | { mime: 'audio/aac'; ext: 'aac'; kind: 'audio' }
  | { mime: 'audio/mp4'; ext: 'm4a'; kind: 'audio' }

const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v)
const ascii = (b: Uint8Array, at: number, text: string) => [...text].every((ch, i) => b[at + i] === ch.charCodeAt(0))

export function sniffFileType(buf: Uint8Array): SniffedType | null {
  if (buf.length < 12) return null
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return { mime: 'image/jpeg', ext: 'jpg', kind: 'image' }
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { mime: 'image/png', ext: 'png', kind: 'image' }
  if (ascii(buf, 0, 'RIFF') && ascii(buf, 8, 'WEBP')) return { mime: 'image/webp', ext: 'webp', kind: 'image' }
  if (ascii(buf, 0, '%PDF-')) return { mime: 'application/pdf', ext: 'pdf', kind: 'pdf' }
  if (startsWith(buf, [0x1a, 0x45, 0xdf, 0xa3])) return { mime: 'audio/webm', ext: 'webm', kind: 'audio' }
  if (ascii(buf, 0, 'OggS')) return { mime: 'audio/ogg', ext: 'ogg', kind: 'audio' }
  if (ascii(buf, 0, 'RIFF') && ascii(buf, 8, 'WAVE')) return { mime: 'audio/wav', ext: 'wav', kind: 'audio' }
  if (ascii(buf, 0, 'ID3') || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0 && (buf[1] & 0x06) !== 0)) {
    // MPEG audio frame sync (layer bits non-zero) or ID3 tag -> mp3; ADTS AAC has layer bits == 0
    return { mime: 'audio/mpeg', ext: 'mp3', kind: 'audio' }
  }
  if (buf[0] === 0xff && (buf[1] & 0xf6) === 0xf0) return { mime: 'audio/aac', ext: 'aac', kind: 'audio' }
  if (ascii(buf, 4, 'ftyp')) return { mime: 'audio/mp4', ext: 'm4a', kind: 'audio' }
  return null
}
