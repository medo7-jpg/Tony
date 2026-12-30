import { and, eq, gt, isNull, or } from 'drizzle-orm'
import { db } from '../db/index.js'
import { subscriptions } from '../db/schema.js'
import { currentMonth } from './auth.js'

/** The subscription table is the source of truth for monthly access. */
export async function isUserSubscribed(userId: string, month = currentMonth()): Promise<boolean> {
  const subscription = await db.query.subscriptions.findFirst({
    where: and(
      eq(subscriptions.userId, userId),
      eq(subscriptions.month, month),
      eq(subscriptions.status, 'active'),
      or(isNull(subscriptions.endsAt), gt(subscriptions.endsAt, new Date())),
    ),
  })
  return Boolean(subscription)
}

/** All users with an active subscription for the month, in ONE query (avoids N+1 in admin lists). */
export async function getSubscribedUserIds(month = currentMonth()): Promise<Set<string>> {
  const rows = await db.select({ userId: subscriptions.userId }).from(subscriptions).where(and(
    eq(subscriptions.month, month),
    eq(subscriptions.status, 'active'),
    or(isNull(subscriptions.endsAt), gt(subscriptions.endsAt, new Date())),
  ))
  return new Set(rows.map((r) => r.userId))
}
