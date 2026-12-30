/**
 * Central staff authorization policy.
 * Legacy admins without an RBAC profile retain backward compatibility;
 * once rbac.profile exists, only an explicit grant or wildcard is accepted.
 */
export function canStaffPerform(input: {
  role: string
  permissions: readonly string[]
  requiredPermission: string
}): boolean {
  if (input.role !== 'admin') return false
  const hasProfile = input.permissions.includes('rbac.profile')
  if (!hasProfile) return true
  return input.permissions.includes('*') || input.permissions.includes(input.requiredPermission)
}

/** Legacy broad admin middleware must never admit delegated staff profiles. */
export function canUseLegacyAdminGuard(input: {
  role: string
  permissions: readonly string[]
}): boolean {
  return input.role === 'admin' && !input.permissions.includes('rbac.profile')
}
