import { and, eq, inArray, ne } from 'drizzle-orm'
import { db } from '../db/index.js'
import { users, staffUserPermissions } from '../db/schema.js'

/** Every grant row of a staff account ('rbac.profile' is the marker that a profile exists). */
export async function getStaffPermissions(userId: string): Promise<string[]> {
  const rows = await db.select({ permission: staffUserPermissions.permission })
    .from(staffUserPermissions).where(eq(staffUserPermissions.userId, userId))
  return rows.map((r) => r.permission)
}

/**
 * Main ("super") admin = an admin account with no RBAC profile (legacy full access)
 * or one that was explicitly granted the wildcard.
 */
export function isSuperAdmin(permissions: readonly string[]): boolean {
  return !permissions.includes('rbac.profile') || permissions.includes('*')
}

/** How many OTHER admin accounts are super admins (used to never remove the last one). */
export async function countOtherSuperAdmins(excludeUserId: string): Promise<number> {
  const admins = await db.select({ id: users.id }).from(users)
    .where(and(eq(users.role, 'admin'), ne(users.id, excludeUserId)))
  if (!admins.length) return 0
  const ids = admins.map((a) => a.id)
  const grants = await db.select({ userId: staffUserPermissions.userId, permission: staffUserPermissions.permission })
    .from(staffUserPermissions).where(inArray(staffUserPermissions.userId, ids))
  const byUser = new Map<string, string[]>()
  for (const g of grants) byUser.set(g.userId, [...(byUser.get(g.userId) ?? []), g.permission])
  return ids.filter((id) => isSuperAdmin(byUser.get(id) ?? [])).length
}
