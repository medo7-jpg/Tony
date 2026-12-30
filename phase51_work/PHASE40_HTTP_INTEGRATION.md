# Phase 40 — HTTP Application Testability & Integration Checks

## الهدف
فصل إنشاء تطبيق Hono عن تشغيل خادم الشبكة وتهيئة حساب الإدارة، حتى يمكن اختبار طبقة HTTP الفعلية دون تشغيل listener أو الاتصال بقاعدة البيانات في الاختبارات العامة.

## التغييرات
1. إنشاء `backend/backend/src/app.ts` وتصدير `createApp()`، مع إبقاء middleware وCORS وsecure headers وrequest correlation وroute mounting و404 وerror handler في مكان واحد.
2. تعديل `backend/backend/src/index.ts` ليكون نقطة تشغيل فقط: تحميل الإعدادات، اختبار اتصال قاعدة البيانات، seed للإدارة، ثم فتح listener.
3. إضافة `backend/backend/test/http-app.test.ts` بستة اختبارات HTTP تغطي:
   - هوية API ورقم الطلب.
   - فحص liveness دون اعتماد على قاعدة البيانات.
   - استجابة 404 بصيغة JSON.
   - رفض endpoint الفيديو عند غياب Authorization قبل أي استعلام DB.
   - CORS للواجهة المحلية.
   - وجود Security Headers.

## التحقق المنفذ
- `node --experimental-strip-types --check` لملفات `app.ts` و`index.ts` واختبار HTTP: نجح.
- `node --experimental-strip-types --test test/video-access-policy.test.ts test/library-access.test.ts`: 14 اختباراً ناجحاً.
- `node --test test/deployment-config.test.mjs`: 8 اختبارات ناجحة.
- `tsc --noEmit`: لم يكتمل؛ تعريفات `@types/node` غير موجودة في مجلد الاعتماديات الحالي.
- `npm test`: لم يبدأ؛ أمر `tsx` غير متاح لأن تثبيت الاعتماديات غير مكتمل.
- اختبارات HTTP الستة أُضيفت لكن لم تُنفذ لنفس سبب غياب `tsx`.

## غير منفذ / حدود المرحلة
- لم يتم تشغيل MySQL أو تنفيذ اختبارات API التي تتطلب بيانات فعلية.
- لم يتم اختبار الدفع أو OTP أو Bunny أو Docker runtime أو Nginx runtime.
- لا تعتبر هذه المرحلة إثباتاً لاكتمال اختبارات التكامل أو جاهزية Production.
- لا توجد Migration جديدة أو تغييرات على بيانات الطلاب.

## التوافق
الحصص المسجلة تظل هي النظام الأساسي. لا يتم تشغيل بث مباشر أو إنشاء خدمة بث.
