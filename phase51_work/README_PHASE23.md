# Phase 23 — تشغيل مراقبة المنصة

## نقاط الفحص

- `GET /health/live` — يتأكد أن عملية الـ API تعمل.
- `GET /health/ready` — يتأكد من عمل الـ API واتصال MySQL. يرجع `503` إذا كانت قاعدة البيانات غير متاحة.
- `GET /api/admin/system/health` — تقرير تشغيلي للمدرس فقط، ويحتاج JWT بصلاحية admin في ترويسة `Authorization: Bearer ...`.

## فحص يدوي من السيرفر

من مجلد المشروع:

```bash
HEALTHCHECK_URL=http://127.0.0.1:3000 ./backend/scripts/healthcheck.sh
```

لو الـ API متاح فقط من خلال Nginx، استخدم عنوان الموقع:

```bash
HEALTHCHECK_URL=https://yourdomain.com ./backend/scripts/healthcheck.sh
```

## Docker

بعد تحديث الملفات:

```bash
cd backend
docker compose config
docker compose up -d --build
docker compose ps
```

حالة API ستظهر في Docker كـ `healthy` بعد نجاح `/health/ready`. وNginx ينتظر جاهزية API عند بدء التشغيل.

## ملاحظات

- مؤشرات الطلبات محفوظة في ذاكرة عملية API فقط، وتبدأ من الصفر بعد إعادة التشغيل.
- لا يتم تخزين أسماء الطلاب أو أرقامهم أو محتوى الطلبات في سجل المؤشرات.
- لم تتم تجربة Docker أو MySQL فعلياً في بيئة إعداد الحزمة؛ نفّذ أوامر التحقق على السيرفر قبل اعتماد التحديث.
