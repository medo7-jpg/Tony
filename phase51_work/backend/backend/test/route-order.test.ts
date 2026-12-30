import test from 'node:test'
import assert from 'node:assert/strict'
import app from '../src/app.js'

// Hono runs the FIRST matching handler. A "/x/:id" route registered before "/x/literal" swallows it
// (this is how GET /api/exams/admin/results used to answer 404 forever).
test('no route is shadowed by an earlier parameterised route', () => {
  const routes = app.routes.filter((r) => r.method !== 'ALL')
  const toRegex = (p: string) => new RegExp('^' + p.replace(/:[^/]+/g, '[^/]+') + '$')
  const shadowed: string[] = []
  routes.forEach((later, j) => {
    if (/:/.test(later.path)) return
    for (const earlier of routes.slice(0, j)) {
      if (earlier.method === later.method && earlier.path !== later.path && /:/.test(earlier.path) && toRegex(earlier.path).test(later.path)) {
        shadowed.push(`${later.method} ${later.path} is hidden behind ${earlier.method} ${earlier.path}`)
        break
      }
    }
  })
  assert.deepEqual(shadowed, [])
})
