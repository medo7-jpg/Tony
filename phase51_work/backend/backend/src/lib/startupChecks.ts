/**
 * Refuses to boot with a configuration that would silently weaken security or break the platform.
 * Pure function (env injected) so it is unit-testable.
 */
export function validateEnvironment(env: NodeJS.ProcessEnv = process.env): string[] {
  const problems: string[] = []
  const nodeEnv = env.NODE_ENV
  if (!nodeEnv || !['production', 'development', 'test'].includes(nodeEnv)) {
    problems.push('NODE_ENV must be exactly "production", "development" or "test" (unset is treated as unsafe)')
  }
  const placeholder = (v?: string) => !v || /CHANGE_THIS|yourdomain|example\.com/i.test(v)

  if (!env.JWT_SECRET || env.JWT_SECRET.length < 32 || placeholder(env.JWT_SECRET)) {
    problems.push('JWT_SECRET must be a real secret of at least 32 characters')
  }
  for (const name of ['DB_HOST', 'DB_USER', 'DB_PASS', 'DB_NAME']) {
    if (!env[name]) problems.push(`${name} is required`)
  }

  if (nodeEnv === 'production') {
    if (!env.FRONTEND_URL || !env.FRONTEND_URL.split(',').every((u) => u.trim().startsWith('https://'))) {
      problems.push('FRONTEND_URL must be the https:// public address')
    }
    const webhook = Boolean(env.OTP_DELIVERY_URL && env.OTP_DELIVERY_SECRET)
    const smtp = Boolean(env.SMTP_HOST && (env.SMTP_FROM || env.SMTP_USER))
    if (!webhook && !smtp) problems.push('OTP delivery is not configured: set SMTP_HOST/SMTP_FROM (+SMTP_USER/SMTP_PASS) or OTP_DELIVERY_URL/OTP_DELIVERY_SECRET')
    if (env.OTP_DELIVERY_URL && !env.OTP_DELIVERY_URL.startsWith('https://')) problems.push('OTP_DELIVERY_URL must use https://')
    for (const name of ['BUNNY_API_KEY', 'BUNNY_STORAGE_ZONE']) {
      if (placeholder(env[name])) problems.push(`${name} is required`)
    }
    if (!env.BUNNY_CDN_URL?.startsWith('https://')) problems.push('BUNNY_CDN_URL must be an https:// URL')
    if (env.BUNNY_CDN_TOKEN_AUTH_ENABLED !== 'true' || placeholder(env.BUNNY_CDN_TOKEN_KEY)) {
      problems.push('BUNNY_CDN_TOKEN_AUTH_ENABLED must be "true" with a real BUNNY_CDN_TOKEN_KEY (otherwise videos cannot be played)')
    }
    if (env.ADMIN_PASS && (env.ADMIN_PASS.length < 10 || placeholder(env.ADMIN_PASS))) {
      problems.push('ADMIN_PASS must be at least 10 characters and not a placeholder')
    }
  }
  return problems
}
