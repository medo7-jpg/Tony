import { z } from 'zod'

/** Human names: any text except characters that can form HTML/markup. */
const personName = z.string().trim().min(2).max(100).regex(/^[^<>]*$/, 'الاسم يحتوي على رموز غير مسموحة')
/** Phone numbers: digits with optional + - ( ) and spaces only. */
const phoneNumber = z.string().trim().min(10).max(20).regex(/^[0-9+\-()\s]+$/, 'رقم الهاتف غير صحيح')

/** Canonicalize email addresses consistently before persistence and lookup. */
export const emailSchema = z.string().trim().toLowerCase().email().max(150)

export const registerSchema = z.object({
  name: personName,
  email: emailSchema,
  password: z.string().min(8).max(128),
  phone: phoneNumber,
  guardianPhone: phoneNumber.optional(),
  guardianName: personName.optional(),
  stage: z.enum(['prep_1', 'prep_2', 'prep_3', 'sec_1', 'sec_2', 'sec_3']),
  section: z.string().trim().max(10).regex(/^[^<>]*$/).optional(),
  deviceId: z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9_.:-]+$/, 'معرّف الجهاز غير صالح'),
})

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
  deviceId: z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9_.:-]+$/, 'معرّف الجهاز غير صالح'),
})

export const verifySchema = z.object({ code: z.string().regex(/^\d{6}$/) })

export const parentRegisterSchema = z.object({
  name: personName,
  email: emailSchema,
  password: z.string().min(8).max(128),
  phone: phoneNumber,
  deviceId: z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9_.:-]+$/, 'معرّف الجهاز غير صالح'),
})

export const forgotPasswordSchema = z.object({ email: emailSchema })
export const resetPasswordSchema = z.object({
  email: emailSchema,
  code: z.string().regex(/^\d{6}$/),
  newPassword: z.string().min(8).max(128),
})
