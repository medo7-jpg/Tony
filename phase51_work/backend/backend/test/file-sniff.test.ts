import test from 'node:test'
import assert from 'node:assert/strict'
import { sniffFileType } from '../src/lib/fileSniff.js'

const pad = (b: number[]) => Uint8Array.from([...b, ...new Array(32).fill(0)])
test('detects real formats from magic bytes', () => {
  assert.equal(sniffFileType(pad([0xff, 0xd8, 0xff, 0xe0]))?.mime, 'image/jpeg')
  assert.equal(sniffFileType(pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))?.mime, 'image/png')
  assert.equal(sniffFileType(Buffer.from('%PDF-1.7\n....'))?.kind, 'pdf')
  assert.equal(sniffFileType(pad([0x1a, 0x45, 0xdf, 0xa3]))?.kind, 'audio')
})
test('HTML/SVG/script disguised as an image or PDF is rejected', () => {
  assert.equal(sniffFileType(Buffer.from('<html><script>alert(1)</script></html>')), null)
  assert.equal(sniffFileType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>')), null)
  assert.equal(sniffFileType(Buffer.from('GIF89a......')), null)
})
