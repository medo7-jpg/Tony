# تشغيل Phase 32 — حماية النسخ الاحتياطي والاستعادة

## إعداد الأسرار
جهّز سرّين مختلفين وعشوائيين، واحفظهما في بيئة الخادم فقط:
- `BACKUP_ENCRYPTION_KEY`
- `BACKUP_HMAC_KEY`

يمكن استخدام `backend/.env.backup.example` كمرجع للأسماء فقط. لا تضع القيم الحقيقية في Git أو داخل ملفات المشروع.

## إنشاء نسخة
من مجلد المشروع على الخادم، وبعد تشغيل Docker Compose:

```bash
export BACKUP_ENCRYPTION_KEY='...'
export BACKUP_HMAC_KEY='...'
./backend/scripts/backup.sh
```

تظل سياسة الاحتفاظ: آخر 7 نسخ يومية و4 نقاط أسبوعية.

## فحص نسخة دون استعادتها

```bash
./backend/scripts/verify-backup.sh ./backups/daily/albda3-YYYYMMDDTHHMMSSZ.sql.gz.enc
```

يجب وجود ملف `.manifest.txt` المجاور وتوفير السرّين.

## الاستعادة

```bash
./backend/scripts/restore.sh ./backups/daily/albda3-YYYYMMDDTHHMMSSZ.sql.gz.enc --confirm
```

الاستعادة تستبدل محتوى قاعدة البيانات المستهدفة. أوقف كتابات التطبيق وفعّل وضع الصيانة أولاً، ثم اكتب اسم قاعدة البيانات حرفياً عند الطلب. ينشئ السكربت نسخة أمان جديدة قبل الاستيراد، ويتوقف إذا فشل ذلك.

## الجدولة
يوجد نموذجا systemd في `backend/systemd/`. عدّل مسار `/opt/albda3` لمسار التثبيت الفعلي، وأنشئ `/etc/albda3/backup.env` بصلاحيات `600` قبل التفعيل.

**تنبيه:** النسخ تشمل قاعدة MySQL فقط، ولا تشمل ملفات الفيديو المخزنة في Bunny.net. لا تختبر الاستعادة على قاعدة الإنتاج.
