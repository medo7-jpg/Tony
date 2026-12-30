import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(process.cwd(), '..', '..')
// Fields a user (student/parent/device) can fill in; they must never reach innerHTML unescaped.
const USER = /\.(deviceId|details|explain|name|userName|studentName|parentName|guardianName|guardianPhone|phone|email|userEmail|text|body|message|title|description|adminNote|adminReply|fileName|examTitle|videoTitle|subjectName|section|note|content|reply|label|ownerName|senderName|address|reason|comment)\b/
const HELPER = /\b(escH|escapeHtml)\s*\(/

for (const page of ['teacher.html', 'student.html', 'parent.html', 'board.html', 'library.html']) {
  test(`${page}: user-controlled fields are HTML-escaped inside template literals`, () => {
    const offenders = []
    readFileSync(resolve(root, page), 'utf8').split('\n').forEach((line, i) => {
      for (const m of line.matchAll(/\$\{([^{}`]*)\}/g)) {
        if (USER.test(m[1]) && !HELPER.test(m[1])) offenders.push(`line ${i + 1}: \${${m[1].slice(0, 60)}}`)
      }
    })
    assert.deepEqual(offenders, [])
  })
}
test('teacher.html escape helper handles 0 and single quotes', () => {
  const src = readFileSync(resolve(root, 'teacher.html'), 'utf8')
  const fn = src.match(/function escH\(v\)\{[^\n]+\}/)?.[0]
  assert.ok(fn, 'robust escH present')
  const escH = new Function(`${fn}; return escH`)()
  assert.equal(escH(0), '0')
  assert.equal(escH(`<img onerror="x" a='b'>`), '&lt;img onerror=&quot;x&quot; a=&#39;b&#39;&gt;')
})
