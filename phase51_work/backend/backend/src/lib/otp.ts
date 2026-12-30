import 'dotenv/config'
import nodemailer, { type Transporter } from 'nodemailer'

type OtpPurpose = 'student_registration' | 'parent_registration' | 'resend' | 'password_reset'

/**
 * One-time-code delivery. Two production options (the first configured wins):
 *   1) OTP_DELIVERY_URL + OTP_DELIVERY_SECRET  -> your own SMS/e-mail bridge (webhook)
 *   2) SMTP_HOST (+ SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM) -> e-mail sent directly by this API
 * In development with neither configured, nothing is sent (the code can be returned
 * to the caller only when NODE_ENV === 'development', see canExposeDevCode()).
 */
export function isOtpDeliveryConfigured(): boolean {
  return Boolean((process.env.OTP_DELIVERY_URL && process.env.OTP_DELIVERY_SECRET) || process.env.SMTP_HOST)
}

/** Dev-only convenience. Never true unless NODE_ENV is exactly "development". */
export function canExposeDevCode(): boolean {
  return process.env.NODE_ENV === 'development' && !isOtpDeliveryConfigured()
}

let transport: Transporter | null = null
function getTransport(): Transporter {
  if (!transport) {
    const port = Number(process.env.SMTP_PORT || 587)
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    })
  }
  return transport
}

const SUBJECTS: Record<OtpPurpose, string> = {
  student_registration: 'كود تفعيل حسابك في منصة المبدع',
  parent_registration: 'كود تفعيل حساب ولي الأمر في منصة المبدع',
  resend: 'كود التفعيل الجديد — منصة المبدع',
  password_reset: 'كود استعادة كلمة المرور — منصة المبدع',
}

async function sendBySmtp(input: { email: string; code: string; purpose: OtpPurpose }): Promise<void> {
  const from = process.env.SMTP_FROM || process.env.SMTP_USER
  if (!from) throw new Error('SMTP_FROM (or SMTP_USER) is required when SMTP_HOST is set')
  const text = `كودك هو: ${input.code}\n\nصالح لمدة 10 دقائق. لا تشاركه مع أي شخص، ولن يطلبه منك أحد من فريق المنصة.\nإذا لم تطلب هذا الكود تجاهل الرسالة.`
  const html = `<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;font-size:16px;line-height:1.8">`
    + `<p>كودك هو:</p><p style="font-size:30px;letter-spacing:6px;font-weight:bold;direction:ltr;text-align:right">${input.code}</p>`
    + `<p>صالح لمدة 10 دقائق. لا تشاركه مع أي شخص، ولن يطلبه منك أحد من فريق المنصة.</p>`
    + `<p style="color:#666">إذا لم تطلب هذا الكود تجاهل الرسالة.</p></div>`
  await getTransport().sendMail({ from, to: input.email, subject: SUBJECTS[input.purpose], text, html })
}

export async function deliverVerificationCode(input: {
  email: string
  phone?: string | null
  code: string
  purpose: OtpPurpose
}): Promise<void> {
  const endpoint = process.env.OTP_DELIVERY_URL
  const secret = process.env.OTP_DELIVERY_SECRET

  if (endpoint && secret) {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
      body: JSON.stringify({ ...input, expiresInSeconds: 600 }),
      signal: AbortSignal.timeout(10000),
    })
    if (!response.ok) throw new Error(`OTP delivery provider returned ${response.status}`)
    return
  }

  if (process.env.SMTP_HOST) {
    await sendBySmtp(input)
    return
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error('OTP delivery is not configured for production (set SMTP_* or OTP_DELIVERY_URL/SECRET)')
  }
  // development / test: nothing to deliver
}
