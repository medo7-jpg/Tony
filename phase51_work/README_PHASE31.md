# تشغيل Phase 31 — رفع الفيديو المباشر

1. لا توجد Migration جديدة لهذه المرحلة.
2. تأكد أن Nginx يحتوي `client_max_body_size 2G` و`proxy_request_buffering off` لمسار API.
3. تأكد من إعداد `BUNNY_API_KEY` و`BUNNY_STORAGE_ZONE` و`BUNNY_STORAGE_HOST` و`BUNNY_CDN_URL`.
4. ثبّت الاعتماديات وشغّل `npm run typecheck` و`npm run build`.
5. جرّب فيديو صغير أولاً، ثم ملفاً كبيراً في بيئة اختبار.
6. راقب حالة الفيديو: `uploading` ثم `ready`، أو `error` عند الفشل.

الواجهة الجديدة تستخدم `POST /api/videos/admin/upload-stream` وترسل الملف كجسم الطلب مباشرة. مسار multipart القديم ما زال موجوداً للتوافق المؤقت فقط.
