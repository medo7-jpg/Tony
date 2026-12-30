import { Next } from 'hono'
import type { AppContext } from '../types.js'
import { verifyToken, uuid } from '../lib/auth.js'
import { db } from '../db/index.js'
import { staffUserPermissions, adminAuditLogs, users } from '../db/schema.js'
import { eq } from 'drizzle-orm'
import { canStaffPerform, canUseLegacyAdminGuard } from '../lib/staffPermissionPolicy.js'

async function authenticateCurrentUser(c: AppContext, token: string) {
  const payload = verifyToken(token)
  if (!payload) return { error: 'الجلسة انتهت — سجل دخولك مرة أخرى', status: 401 as const }
  // JWT claims are never trusted as the source of current role or account state.
  const user = await db.query.users.findFirst({
    where: eq(users.id, payload.id),
    columns: { id: true, role: true, sessionVersion: true, verified: true },
  })
  if (!user || !user.verified || user.sessionVersion !== payload.sessionVersion || user.role !== payload.role) {
    return { error: 'الجلسة لم تعد صالحة — سجل دخولك مرة أخرى', status: 401 as const }
  }
  c.set('userId', user.id)
  c.set('userRole', user.role)
  return { user }
}

export async function requireAuth(c: AppContext, next: Next) {
  const header = c.req.header('Authorization')
  if (!header?.startsWith('Bearer ')) return c.json({ error: 'غير مصرح — سجل دخولك أولاً' }, 401)
  const result = await authenticateCurrentUser(c, header.slice(7))
  if ('error' in result) return c.json({ error: result.error }, result.status)
  await next()
}

export async function requireAdmin(c: AppContext, next: Next) {
  const header = c.req.header('Authorization')
  if (!header?.startsWith('Bearer ')) return c.json({ error: 'غير مصرح' }, 401)
  const result = await authenticateCurrentUser(c, header.slice(7))
  if ('error' in result) return c.json({ error: result.error }, result.status)
  if (result.user.role !== 'admin') return c.json({ error: 'هذا المسار للمدرس فقط' }, 403)
  // Legacy guard is intentionally super-admin-only. Delegated staff must use
  // requirePermission(permission), preventing future routes from bypassing RBAC.
  const profile = await db.select({ permission: staffUserPermissions.permission })
    .from(staffUserPermissions).where(eq(staffUserPermissions.userId, result.user.id))
  if (!canUseLegacyAdminGuard({ role: result.user.role, permissions: profile.map((grant) => grant.permission) })) {
    return c.json({ error: 'يجب تحديد صلاحية دقيقة لهذا المسار' }, 403)
  }
  await next()
}

export async function requireStudent(c: AppContext, next: Next) {
  const header = c.req.header('Authorization')
  if (!header?.startsWith('Bearer ')) return c.json({ error: 'غير مصرح — سجل دخولك أولاً' }, 401)
  const result = await authenticateCurrentUser(c, header.slice(7))
  if ('error' in result) return c.json({ error: result.error }, result.status)
  if (result.user.role !== 'student') return c.json({ error: 'هذه الخدمة مخصصة لحساب الطالب' }, 403)
  await next()
}

// Permission-gated staff action. Admin accounts without an explicit permission
// profile remain legacy super-admins for backward compatibility. Once a profile
// exists, only explicitly granted permissions pass.
export function requirePermission(permission: string) {
  return async function permissionMiddleware(c: AppContext, next: Next) {
    const header = c.req.header('Authorization')
    if (!header?.startsWith('Bearer ')) return c.json({ error: 'غير مصرح' }, 401)
    const result = await authenticateCurrentUser(c, header.slice(7))
    if ('error' in result) return c.json({ error: result.error }, result.status)
    if (result.user.role !== 'admin') return c.json({ error: 'هذه الصلاحية للموظفين المخولين فقط' }, 403)
    const grants = await db.select({ permission: staffUserPermissions.permission })
      .from(staffUserPermissions).where(eq(staffUserPermissions.userId, result.user.id))
    if (!canStaffPerform({ role: result.user.role, permissions: grants.map((grant) => grant.permission), requiredPermission: permission })) {
      return c.json({ error: 'ليست لديك صلاحية لتنفيذ هذا الإجراء', requiredPermission: permission }, 403)
    }
    await next()
  }
}

export async function writeAdminAudit(c: AppContext, action: string, targetType?: string, targetId?: string, details?: Record<string, unknown>) {
  await db.insert(adminAuditLogs).values({
    id: uuid(), actorUserId: c.get('userId'), action, targetType: targetType ?? null,
    targetId: targetId ?? null, details: details ?? null,
    ipAddress: (c.req.header('x-real-ip') ?? '').trim().slice(0, 45) || null, // set by nginx; X-Forwarded-For's first hop is client-controlled
  })
}
