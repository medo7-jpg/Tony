/** Normalize Egyptian mobile numbers used as transfer contact numbers. */
export function normalizeEgyptianMobile(value: string): string | null {
  const compact = value.trim().replace(/[\s()-]/g, '')
  const normalized = compact.startsWith('+20') ? `0${compact.slice(3)}`
    : compact.startsWith('0020') ? `0${compact.slice(4)}`
    : compact
  return /^01[0125]\d{8}$/.test(normalized) ? normalized : null
}

/** Keep the configured monthly price finite, positive, and at most 2 decimals. */
export function isValidMonthlyPrice(value: string): boolean {
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(value.trim())) return false
  const amount = Number(value)
  return Number.isFinite(amount) && amount > 0
}

export function paymentTransition(current: 'pending' | 'accepted' | 'rejected', next: 'accepted' | 'rejected'):
  'allowed' | 'already_in_target_state' | 'conflict' {
  if (current === next) return 'already_in_target_state'
  if (current !== 'pending') return 'conflict'
  return 'allowed'
}
