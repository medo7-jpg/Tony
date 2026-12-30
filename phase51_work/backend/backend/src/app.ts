import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { bodyLimit } from 'hono/body-limit'
import { signMediaResponses } from './lib/mediaSigning.js'
import { prettyJSON } from 'hono/pretty-json'
import { secureHeaders } from 'hono/secure-headers'

import { checkDatabaseReady, db } from './db/index.js'
import { recordRequest } from './lib/telemetry.js'
import { createRequestId, recordError, writeLog } from './lib/observability.js'
import { eq } from 'drizzle-orm'
import { offers } from './db/schema.js'

import authRouter from './routes/auth.js'
import videosRouter from './routes/videos.js'
import paymentsRouter from './routes/payments.js'
import examsRouter from './routes/exams.js'
import qaRouter from './routes/qa.js'
import adminRouter from './routes/admin.js'
import subjectsRouter from './routes/subjects.js'
import boardsRouter from './routes/boards.js'
import libraryRouter from './routes/library.js'
import notificationsRouter from './routes/notifications.js'

/** Build the HTTP application without opening a listener or seeding the database.
 * This makes the real middleware and route mounting testable through app.request().
 */
export function createApp() {
  const app = new Hono()

  app.use('*', async (c, next) => {
    const requestId = createRequestId()
    const started = Date.now()
    c.set('requestId' as never, requestId as never)
    await next()
    const durationMs = Date.now() - started
    recordRequest(c.req.method, c.req.path, c.res.status, durationMs)
    c.header('X-Request-Id', requestId)
    if (c.res.status >= 400) writeLog(c.res.status >= 500 ? 'error' : 'warn', 'http_request_failed', {
      requestId, method: c.req.method, route: c.req.path.split('/').slice(0, 3).join('/'), status: c.res.status, durationMs,
    })
  })

  app.use('*', prettyJSON())
  app.use('*', secureHeaders())
  const configuredOrigins = (process.env.FRONTEND_URL || '')
    .split(',').map((value) => value.trim()).filter(Boolean)
    .filter((value) => {
      try {
        const parsed = new URL(value)
        return parsed.origin === value && (parsed.protocol === 'https:' || process.env.NODE_ENV !== 'production' && parsed.protocol === 'http:')
      } catch { return false }
    })
  const allowedOrigins = configuredOrigins.length
    ? configuredOrigins
    : process.env.NODE_ENV === 'production' ? [] : ['http://localhost:5500', 'http://127.0.0.1:5500']
  app.use('*', cors({
    origin: allowedOrigins,
    allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'X-Email'],
    credentials: true,
  }))

  // Body-size ceilings enforced INSIDE the app (formData()/json() buffer the whole body in memory,
  // so an oversized request must be rejected before it is read). Large video uploads are streamed.
  const MB = 1024 * 1024
  const tooLarge = (c: import('hono').Context) => c.json({ error: 'حجم الطلب أكبر من المسموح' }, 413)
  const ceilings: Array<[RegExp, number]> = [
    [/^\/api\/payments\/submit$/, 6 * MB],
    [/^\/api\/qa\/ask$/, 20 * MB],
    [/^\/api\/qa\/[^/]+\/messages$/, 10 * MB],
    [/^\/api\/qa\/admin\/[^/]+\/reply$/, 20 * MB],
    [/^\/api\/library\/admin\/upload$/, 22 * MB],
    [/^\/api\/videos\/admin\/upload$/, 64 * MB],
  ]
  const STREAMED = /^\/api\/videos\/admin\/upload-stream$/
  app.use('/api/*', async (c, next) => {
    if (STREAMED.test(c.req.path)) return next()
    const hit = ceilings.find(([re]) => re.test(c.req.path))
    return bodyLimit({ maxSize: hit ? hit[1] : 1.5 * MB, onError: tooLarge })(c, next)
  })
  app.use('/api/payments/*', signMediaResponses)
  app.use('/api/library/*', signMediaResponses)
  app.use('/api/qa/*', signMediaResponses)
  app.use('/api/admin/*', signMediaResponses)

  app.get('/', c => c.json({ status: 'ok', name: 'AlMbda3 API', version: '1.0.0' }))
  app.get('/health', c => c.json({ status: 'ok', time: new Date().toISOString() }))
  app.get('/health/live', c => c.json({ status: 'alive', time: new Date().toISOString() }))
  app.get('/health/ready', async (c) => {
    const database = await checkDatabaseReady()
    return c.json({
      status: database ? 'ready' : 'not_ready',
      checks: { database: database ? 'ok' : 'failed' },
      time: new Date().toISOString(),
    }, database ? 200 : 503)
  })

  app.route('/api/auth', authRouter)
  app.route('/api/videos', videosRouter)
  app.route('/api/payments', paymentsRouter)
  app.route('/api/exams', examsRouter)
  app.route('/api/qa', qaRouter)
  app.route('/api/admin', adminRouter)
  app.route('/api/subjects', subjectsRouter)
  app.route('/api/boards', boardsRouter)
  app.route('/api/library', libraryRouter)
  app.route('/api/notifications', notificationsRouter)

  app.get('/api/offers', async (c) => {
    const rows = await db.query.offers.findMany({ where: eq(offers.active, true) })
    return c.json({ offers: rows })
  })

  app.notFound(c => c.json({ error: 'المسار غير موجود' }, 404))
  app.onError((err, c) => {
    const requestId = c.get('requestId' as never) as string | undefined
    recordError({ level: 'error', code: 'UNHANDLED_SERVER_ERROR', message: err.message || 'Unhandled server error', requestId, route: c.req.path.split('/').slice(0, 3).join('/'), status: 500 })
    return c.json({ error: 'خطأ في الخادم — حاول مرة أخرى', requestId }, 500)
  })

  return app
}

const app = createApp()
export default app
