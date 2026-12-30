import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(process.cwd(), '..', '..')
const read = (path) => readFileSync(resolve(root, path), 'utf8')

const compose = read('backend/docker-compose.yml')
const nginx = read('backend/nginx/nginx.conf')
const dockerfile = read('backend/backend/Dockerfile')
const workflow = read('.github/workflows/backend-check.yml')
const envExample = read('backend/.env.example')
const deploy = read('backend/deploy.sh')
const renewal = read('backend/scripts/renew-certificates.sh')

test('database is bound to loopback and API is not published directly', () => {
  assert.match(compose, /127\.0\.0\.1:3306:3306/)
  const apiBlock = compose.split(/\n  api:\n/)[1]?.split(/\n  # ── Nginx/)[0] ?? ''
  assert.ok(apiBlock, 'API service block exists')
  assert.match(apiBlock, /expose:\s*\n\s*- "3000"/)
  assert.doesNotMatch(apiBlock, /\n\s*ports:/)
})

test('Nginx sends API traffic to the internal service and enforces TLS', () => {
  assert.match(nginx, /return 301 https:\/\/\$host\$request_uri/)
  assert.match(nginx, /listen 443 ssl/)
  assert.match(nginx, /proxy_pass\s+http:\/\/api:3000/)
  assert.match(nginx, /Strict-Transport-Security/)
  assert.match(nginx, /location ~ \/\\\./)
})

test('production backend container runs as an unprivileged node user', () => {
  assert.match(dockerfile, /FROM node:22-alpine AS production/)
  assert.match(dockerfile, /COPY --from=builder --chown=node:node \/app\/dist \.\/dist/)
  assert.match(dockerfile, /\nUSER node\n/)
})

test('CI runs type checks, build, configuration checks and tests', () => {
  for (const command of ['npm ci', 'npm run typecheck', 'npm run build', 'npm run test:config', 'npm test']) {
    assert.ok(workflow.includes(command), `CI includes ${command}`)
  }
})

test('services use no-new-privileges hardening', () => {
  assert.equal((compose.match(/no-new-privileges:true/g) ?? []).length, 4)
})


test('deployment template contains every required production integration setting', () => {
  for (const key of ['DB_NAME', 'DB_USER', 'DB_ROOT_PASS', 'DB_PASS', 'JWT_SECRET', 'FRONTEND_URL', 'ADMIN_EMAIL', 'ADMIN_PASS', 'BUNNY_API_KEY', 'BUNNY_STORAGE_ZONE', 'BUNNY_CDN_URL', 'BUNNY_CDN_TOKEN_KEY', 'BUNNY_CDN_TOKEN_AUTH_ENABLED', 'OTP_DELIVERY_URL', 'OTP_DELIVERY_SECRET']) {
    assert.match(envExample, new RegExp(`^${key}=`, 'm'), `template contains ${key}`)
  }
  assert.match(deploy, /BUNNY_CDN_TOKEN_AUTH_ENABLED:-false/ )
  assert.match(deploy, /OTP_DELIVERY_URL must use HTTPS/)
})

test('certificate renewal installs renewed files before restarting Nginx', () => {
  assert.match(renewal, /install -m 644.*fullchain\.pem/)
  assert.match(renewal, /install -m 600.*privkey\.pem/)
  assert.match(renewal, /restart nginx/)
  assert.match(deploy, /renew-certificates\.sh/)
})

test('security headers preserve same-origin microphone recording support', () => {
  assert.match(nginx, /microphone=\(self\)/)
})

test('database schema is built by a one-shot migrate service before the API starts', () => {
  assert.match(compose, /\n  migrate:\n/)
  assert.match(compose, /command:\s*\["node", "dist\/migrate\.js"\]/)
  assert.match(compose, /migrate:\s*\n\s*condition: service_completed_successfully/)
  assert.match(dockerfile, /npm run db:generate:baseline/)\n  assert.match(dockerfile, /COPY --from=builder --chown=node:node \/app\/db-migrations \.\/db-migrations/)
})

test('one-time-code delivery settings reach the API container', () => {
  for (const key of ['SMTP_HOST', 'SMTP_FROM', 'SMTP_USER', 'SMTP_PASS', 'OTP_DELIVERY_URL', 'OTP_DELIVERY_SECRET']) {
    assert.match(compose, new RegExp(`${key}:\\s+\\$\\{${key}`), `compose passes ${key}`)
    assert.match(envExample, new RegExp(`^${key}=`, 'm'), `env template has ${key}`)
  }
})

test('MySQL 8 config contains no removed query-cache options', () => {
  assert.doesNotMatch(read('backend/mysql/my.cnf'), /^\s*query_cache/m)
})

test('Nginx: small default body, per-endpoint upload ceilings, 429 status, CSP, spoof-proof client IP', () => {
  assert.match(nginx, /client_max_body_size 2m;/)
  assert.doesNotMatch(nginx, /http\s*\{[\s\S]*?client_max_body_size 2G;[\s\S]*?server\s*\{/)
  assert.match(nginx, /location = \/api\/videos\/admin\/upload-stream \{[^}]*client_max_body_size 2g;/)
  assert.match(nginx, /limit_req_status\s+429;/)
  assert.match(nginx, /Content-Security-Policy/)
  assert.match(nginx, /connect-src 'self'/)
  assert.match(read('backend/nginx/proxy_api.conf'), /X-Forwarded-For \$remote_addr;/)
  assert.doesNotMatch(read('backend/nginx/proxy_api.conf'), /proxy_add_x_forwarded_for/)
})

test('certificate renewal stops Nginx only while certbot needs port 80 and always restarts it', () => {
  assert.match(deploy, /--pre-hook '\$COMPOSE stop nginx'/)
  assert.match(deploy, /--post-hook '\$COMPOSE start nginx'/)
})

test('deploy script accepts SMTP or webhook OTP delivery', () => {
  assert.match(deploy, /SMTP_HOST/)
  assert.match(deploy, /one-time-code delivery/i)
})
