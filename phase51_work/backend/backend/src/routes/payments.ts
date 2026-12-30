import { Hono } from 'hono'
import { createHash } from 'node:crypto'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import { eq, and, desc, gt, isNull, or } from 'drizzle-orm'
import { db } from '../db/index.js'
import { payments, users, config, subscriptions, notifications } from '../db/schema.js'
import { requireStudent, requirePermission } from '../middleware/auth.js'
import { uploadReceipt, deleteFromBunny } from '../lib/bunny.js'
import { uuid, currentMonth } from '../lib/auth.js'
import { isUserSubscribed } from '../lib/subscriptions.js'
import { isValidMonthlyPrice, normalizeEgyptianMobile, paymentTransition } from '../lib/paymentPolicy.js'

const paymentsRouter = new Hono()

const paymentStatusSchema = z.enum(['pending', 'accepted', 'rejected'])

// Public, deliberately limited payment instructions for the student checkout UI.
paymentsRouter.get('/public/config', async (c) => {
  const rows = await db.query.config.findMany()
  const values = new Map(rows.map((row) => [row.key, row.value]))
  return c.json({ config: {
    monthly_price: values.get('monthly_price') ?? '150',
    vodafone_number: values.get('vodafone_number') ?? '',
    platform_name: values.get('platform_name') ?? 'المبدع في الرياضة',
  } })
})

// ── GET /payments/my — student's payment history ──
paymentsRouter.get('/my', requireStudent, async (c) => {
  const userId = (c as any).get('userId') as string

  const history = await db.query.payments.findMany({
    where: eq(payments.userId, String(userId)),
    orderBy: [desc(payments.createdAt)],
  })

  return c.json({ payments: history })
})

// ── GET /payments/status — check current month ──
paymentsRouter.get('/status', requireStudent, async (c) => {
  const userId = (c as any).get('userId') as string
  const month  = currentMonth()

  const payment = await db.query.payments.findFirst({
    where: and(eq(payments.userId, String(userId)), eq(payments.month, month)),
    orderBy: [desc(payments.createdAt)],
  })

  const isPaid = await isUserSubscribed(String(userId), month)

  return c.json({
    month,
    isPaid,
    status:  payment?.status ?? null,
    payment: payment ?? null,
  })
})

// ── POST /payments/submit — student submits payment ──
paymentsRouter.post('/submit', requireStudent, async (c) => {
  const userId = (c as any).get('userId') as string
  const month  = currentMonth()

  // Fast-path checks improve UX; the authoritative checks happen again
  // under a per-user database lock immediately before inserting the request.
  if (await isUserSubscribed(String(userId), month)) {
    return c.json({ error: 'أنت مشترك بالفعل هذا الشهر' }, 409)
  }

  // Get price from config
  const priceConfig = await db.query.config.findFirst({
    where: eq(config.key, 'monthly_price'),
  })
  const amount = Number(priceConfig?.value ?? 150)
  if (!Number.isFinite(amount) || amount <= 0) return c.json({ error: 'إعداد سعر الاشتراك غير صالح' }, 503)

  const formData = await c.req.formData()
  const file     = formData.get('receipt') as File | null
  const phoneValue = formData.get('phone')
  const rawPhone = typeof phoneValue === 'string' ? phoneValue : ''
  const phone = normalizeEgyptianMobile(rawPhone)

  if (!file || !rawPhone.trim()) {
    return c.json({ error: 'صورة الإيصال ورقم التحويل مطلوبان' }, 400)
  }
  if (!phone) return c.json({ error: 'رقم التحويل يجب أن يكون رقم موبايل مصرياً صحيحاً' }, 400)
  if (file.size <= 0 || file.size > 5 * 1024 * 1024) {
    return c.json({ error: 'حجم صورة الإيصال يجب ألا يتجاوز 5 ميجابايت' }, 400)
  }
  const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])
  if (!allowedTypes.has(file.type)) return c.json({ error: 'صيغة الإيصال يجب أن تكون JPG أو PNG أو WEBP' }, 400)

  const buffer = Buffer.from(await file.arrayBuffer())
  // Do not trust the browser-provided MIME type; verify the actual file signature.
  const isJpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
  const isPng = buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  const isWebp = buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP'
  if (!(isJpeg || isPng || isWebp)) return c.json({ error: 'محتوى الملف ليس صورة JPG أو PNG أو WEBP صالحة' }, 415)

  const receiptHash = createHash('sha256').update(buffer).digest('hex')
  const duplicateProof = await db.query.payments.findFirst({ where: eq(payments.receiptHash, receiptHash) })
  if (duplicateProof) return c.json({ error: 'لا يمكن إعادة استخدام صورة إيصال سبق إرسالها' }, 409)

  const id = uuid()
  const ext = isPng ? 'png' : isWebp ? 'webp' : 'jpg'
  const remotePath = `receipts/${id}.${ext}`
  const receiptUrl = await uploadReceipt(buffer, id, ext)

  try {
    // Serialize submissions for the same student/month. This closes the race
    // where two requests both pass the initial pending/subscription checks.
    const outcome = await db.transaction(async (tx) => {
      const [student] = await tx.select({ id: users.id })
        .from(users).where(eq(users.id, String(userId))).limit(1).for('update')
      if (!student) return 'missing_student' as const

      const [activeSubscription] = await tx.select({ id: subscriptions.id })
        .from(subscriptions)
        .where(and(
          eq(subscriptions.userId, String(userId)),
          eq(subscriptions.month, month),
          eq(subscriptions.status, 'active'),
          or(isNull(subscriptions.endsAt), gt(subscriptions.endsAt, new Date())),
        ))
        .limit(1)
      if (activeSubscription) return 'already_subscribed' as const

      const [pendingPayment] = await tx.select({ id: payments.id })
        .from(payments)
        .where(and(
          eq(payments.userId, String(userId)),
          eq(payments.month, month),
          eq(payments.status, 'pending'),
        ))
        .limit(1)
      if (pendingPayment) return 'already_pending' as const

      await tx.insert(payments).values({
        id, userId, month, amount, phone: phone.trim(), receiptUrl, receiptHash, status: 'pending',
      })
      return 'created' as const
    })

    if (outcome !== 'created') {
      await deleteFromBunny(remotePath).catch(() => undefined)
      if (outcome === 'missing_student') return c.json({ error: 'حساب الطالب غير موجود' }, 404)
      if (outcome === 'already_subscribed') return c.json({ error: 'أنت مشترك بالفعل هذا الشهر' }, 409)
      return c.json({ error: 'طلبك في انتظار المراجعة بالفعل' }, 409)
    }
  } catch (error) {
    // The unique receipt-hash index remains the cross-user/concurrent final guard.
    await deleteFromBunny(remotePath).catch(() => undefined)
    const dbError = error as { code?: string; errno?: number }
    if (dbError?.code === 'ER_DUP_ENTRY' || dbError?.errno === 1062) {
      return c.json({ error: 'لا يمكن إعادة استخدام صورة إيصال سبق إرسالها' }, 409)
    }
    throw error
  }

  return c.json({ message: 'تم إرسال الطلب — انتظر موافقة المستر', paymentId: id }, 201)
})

// ══════════════════════════════════════════════
// ADMIN ROUTES
// ══════════════════════════════════════════════

// ── GET /payments/admin/all — all payment requests ──
paymentsRouter.get('/admin/all', requirePermission('payments.review'), async (c) => {
  const rawStatus = c.req.query('status')
  const parsedStatus = rawStatus ? paymentStatusSchema.safeParse(rawStatus) : null
  if (rawStatus && !parsedStatus?.success) return c.json({ error: 'حالة الدفع غير صحيحة' }, 400)
  const status = parsedStatus?.success ? parsedStatus.data : undefined
  const month  = c.req.query('month') || currentMonth()
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return c.json({ error: 'الشهر غير صحيح' }, 400)

  const rows = await db.query.payments.findMany({
    where: and(
      eq(payments.month, month),
      status ? eq(payments.status, status) : undefined
    ),
    orderBy: [desc(payments.createdAt)],
  })

  // Join user names manually
  const result = await Promise.all(rows.map(async (p) => {
    const user = await db.query.users.findFirst({
      where: eq(users.id, p.userId),
    })
    return {
      ...p,
      userName:  user?.name,
      userEmail: user?.email,
      userPhone: user?.phone,
      userStage: user?.stage,
    }
  }))

  return c.json({ payments: result })
})

// ── POST /payments/admin/:id/accept ───────────
paymentsRouter.post('/admin/:id/accept', requirePermission('payments.review'), async (c) => {
  const payId = c.req.param('id') as string

  const outcome = await db.transaction(async (tx) => {
    // Read the owner first, then acquire locks in the same user -> payment
    // order used by submissions. Re-read the payment after locking it.
    const [paymentHint] = await tx.select().from(payments)
      .where(eq(payments.id, payId)).limit(1)
    if (!paymentHint) return 'missing' as const

    const [student] = await tx.select({ id: users.id })
      .from(users).where(eq(users.id, paymentHint.userId)).limit(1).for('update')
    if (!student) throw new Error('Payment references a missing student account')

    const [payment] = await tx.select().from(payments)
      .where(eq(payments.id, payId)).limit(1).for('update')
    if (!payment) return 'missing' as const
    const transition = paymentTransition(payment.status, 'accepted')
    if (transition === 'conflict') return 'rejected' as const
    if (transition === 'already_in_target_state') return 'accepted' as const

    const [activeSubscription] = await tx.select({ id: subscriptions.id })
      .from(subscriptions)
      .where(and(
        eq(subscriptions.userId, payment.userId),
        eq(subscriptions.month, payment.month),
        eq(subscriptions.status, 'active'),
        or(isNull(subscriptions.endsAt), gt(subscriptions.endsAt, new Date())),
      ))
      .limit(1).for('update')
    if (activeSubscription) return 'already_covered' as const

    await tx.update(payments).set({ status: 'accepted' })
      .where(and(eq(payments.id, payId), eq(payments.status, 'pending')))

    const monthStart = new Date(`${payment.month}-01T00:00:00.000Z`)
    const nextMonth = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 1))
    await tx.insert(subscriptions).values({
      id: uuid(), userId: payment.userId, month: payment.month, status: 'active',
      paymentId: payment.id, startsAt: monthStart, endsAt: nextMonth,
    }).onDuplicateKeyUpdate({
      set: { status: 'active', paymentId: payment.id, startsAt: monthStart, endsAt: nextMonth },
    })
    await tx.update(users).set({ paidMonth: payment.month }).where(eq(users.id, payment.userId))
    // Keep the student notification atomic with payment acceptance and activation.
    await tx.insert(notifications).values({
      id: uuid(), userId: payment.userId, title: 'تم قبول الدفع',
      body: `تم قبول اشتراكك لشهر ${payment.month} وتفعيل المحتوى الخاص بك.`, kind: 'success',
    })
    return 'processed' as const
  })

  if (outcome === 'missing') return c.json({ error: 'غير موجود' }, 404)
  if (outcome === 'rejected') return c.json({ error: 'لا يمكن قبول طلب مرفوض؛ اطلب من الطالب إعادة الإرسال' }, 409)
  if (outcome === 'accepted') return c.json({ message: 'الاشتراك مقبول بالفعل' })
  if (outcome === 'already_covered') return c.json({ error: 'اشتراك الطالب لهذا الشهر مفعّل بالفعل؛ لم يتم اعتماد هذا الطلب مرة أخرى' }, 409)
  return c.json({ message: 'تم قبول الاشتراك وتفعيله للطالب ✅' })
})

// ── POST /payments/admin/:id/reject ──────────
paymentsRouter.post('/admin/:id/reject', requirePermission('payments.review'), zValidator('json', z.object({
  note: z.string().max(300).optional(),
})), async (c) => {
  const payId = c.req.param('id') as string
  const { note } = c.req.valid('json')

  const outcome = await db.transaction(async (tx) => {
    const [payment] = await tx.select().from(payments).where(eq(payments.id, payId)).limit(1).for('update')
    if (!payment) return 'missing' as const
    const transition = paymentTransition(payment.status, 'rejected')
    if (transition === 'conflict') return 'accepted' as const
    if (transition === 'already_in_target_state') return 'rejected' as const
    await tx.update(payments).set({ status: 'rejected', adminNote: note ?? null })
      .where(and(eq(payments.id, payId), eq(payments.status, 'pending')))
    await tx.insert(notifications).values({
      id: uuid(), userId: payment.userId, title: 'تعذر قبول الدفع',
      body: note ? `تم رفض إثبات الدفع. ملاحظة المدرس: ${note}` : 'تم رفض إثبات الدفع. راجع المدرس لمعرفة التفاصيل ثم أعد إرسال إثبات صحيح.',
      kind: 'warning',
    })
    return 'processed' as const
  })
  if (outcome === 'missing') return c.json({ error: 'طلب الدفع غير موجود' }, 404)
  if (outcome === 'accepted') return c.json({ error: 'لا يمكن رفض طلب تم قبوله' }, 409)
  if (outcome === 'rejected') return c.json({ message: 'الطلب مرفوض بالفعل' })
  return c.json({ message: 'تم رفض الطلب' })
})

// ── GET /payments/admin/config — price etc ───
paymentsRouter.get('/admin/config', requirePermission('payments.review'), async (c) => {
  const rows = await db.query.config.findMany()
  const cfg  = Object.fromEntries(rows.map(r => [r.key, r.value]))
  return c.json({ config: cfg })
})

// ── PUT /payments/admin/config — update price ─
paymentsRouter.put('/admin/config', requirePermission('payments.review'), zValidator('json', z.object({
  monthly_price: z.string().trim().refine(isValidMonthlyPrice, 'السعر يجب أن يكون رقماً موجباً وبحد أقصى منزلتين عشريتين').optional(),
  vodafone_number: z.string().trim().max(30).optional(),
  platform_name: z.string().trim().min(1).max(100).optional(),
}).refine((body) => Object.values(body).some((value) => value !== undefined), 'يجب إرسال إعداد واحد على الأقل')), async (c) => {
  const body = c.req.valid('json')

  await db.transaction(async (tx) => {
    for (const [key, value] of Object.entries(body)) {
      if (value === undefined) continue
      await tx.insert(config)
        .values({ key, value })
        .onDuplicateKeyUpdate({ set: { value } })
    }
  })

  return c.json({ message: 'تم حفظ الإعدادات' })
})

export default paymentsRouter
