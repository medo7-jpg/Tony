# المرحلة التاسعة — تأمين كود التفعيل OTP

## ما تم تغييره
- توليد كود OTP باستخدام `crypto.randomInt` بدلاً من `Math.random`.
- تخزين SHA-256 hash للكود بدلاً من تخزين الكود الصريح.
- إضافة `verify_code_expires_at` وجعل صلاحية الكود 10 دقائق.
- إضافة endpoint لإعادة إرسال الكود مع فترة انتظار قصيرة.
- إضافة adapter عام لإرسال OTP من الخادم إلى مزود خارجي عبر HTTPS webhook.
- عدم إعادة الكود للمتصفح في الإنتاج؛ يظهر في التطوير فقط عندما لا يكون مزود الإرسال مضبوطاً.
- في الإنتاج، التسجيل يفشل برسالة خدمة غير متاحة إذا لم يتم إعداد مزود OTP، بدلاً من إنشاء حساب لا يمكن تفعيله.
- إضافة migration رقم `0007_otp_expiry.sql` لتوسيع حقل الكود إلى 64 حرفاً وإضافة وقت الانتهاء وإبطال الأكواد القديمة غير المفعلة.

## عقد مزود OTP
اضبط المتغيرين التاليين في بيئة الخادم فقط:

```env
OTP_DELIVERY_URL=https://YOUR-TRUSTED-OTP-BRIDGE.example/send
OTP_DELIVERY_SECRET=LONG_RANDOM_SECRET
```

يرسل الخادم POST JSON بالشكل التالي:

```json
{
  "email": "student@example.com",
  "phone": "+201000000000",
  "code": "1234",
  "purpose": "student_registration",
  "expiresInSeconds": 600
}
```

القيم الممكنة لـ `purpose`: `student_registration`, `parent_registration`, `resend`.
يجب أن يتحقق الجسر من Bearer secret، ويرسل الكود إلى قناة موثوقة (SMS أو بريد)، ولا يسجل الكود في logs. هذا adapter وليس تكاملاً مباشراً مع Twilio أو WhatsApp؛ يجب توفير الجسر/مزود الإرسال الفعلي وإجراء اختبار تسليم قبل الإنتاج.

## فحوصات منفذة
- TypeScript transpile/syntax: 21/21 ملفاً دون أخطاء صياغة.
- JavaScript المضمن في student/teacher/parent/board/library: نجح.
- `npm ci --ignore-scripts --no-audit --no-fund`: انتهى بمهلة في بيئة العمل؛ لذلك لم يتم إثبات `typecheck` أو `build`.
- لم يتم اختبار migration على MySQL فعلي أو اختبار تسليم OTP إلى هاتف/بريد حقيقي.

## ترتيب الترحيل
الحزمة لا تحتوي migrations الأساسية `0001` إلى `0003`؛ تحتوي فقط `0004` إلى `0007`. لا تشغّلها على قاعدة بيانات فارغة. تأكد من تطبيق مخطط الأساس السابق أولاً، وخذ نسخة احتياطية، واختبر `0007` على staging. الأكواد المعلقة القديمة ستُبطل عمداً بعد الترحيل.

## ما تبقى
- اختيار مزود SMS/Email وتنفيذ/استضافة webhook adapter.
- استخدام rate limiter مشترك (Redis أو gateway) بدلاً من حدود الذاكرة المحلية فقط.
- استكمال رفع Bunny المباشر القابل للاستكمال من المتصفح؛ `formData()` ما زال قد يستهلك ذاكرة الخادم.
- تثبيت الاعتماديات وتشغيل `npm run check`، ثم اختبارات MySQL وتكامل فعلية.
