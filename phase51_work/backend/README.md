# 🎓 AlMbda3 Platform — Backend

## الهيكل الكامل

```
albda3/
├── backend/
│   └── src/
│       ├── db/
│       │   ├── schema.ts     ← كل الجداول
│       │   └── index.ts      ← MySQL connection pool
│       ├── routes/
│       │   ├── auth.ts       ← تسجيل / دخول / تفعيل
│       │   ├── videos.ts     ← الفيديوهات + Bunny.net
│       │   ├── payments.ts   ← طلبات الاشتراك
│       │   ├── exams.ts      ← الامتحانات والنتائج
│       │   ├── qa.ts         ← الأسئلة والردود
│       │   └── admin.ts      ← لوحة التحكم + Analytics
│       ├── middleware/
│       │   └── auth.ts       ← JWT middleware
│       ├── lib/
│       │   ├── auth.ts       ← JWT + bcrypt helpers
│       │   └── bunny.ts      ← Bunny.net CDN upload
│       └── index.ts          ← Main Hono app
├── student.html              ← واجهة الطالب
├── teacher.html              ← واجهة المدرس
├── parent.html               ← واجهة ولي الأمر
├── board.html                ← السبورة التفاعلية
├── library.html              ← المكتبة التعليمية
├── backend/frontend/api.js   ← عميل API مساعد (نفس النطاق /api)
├── backend/nginx/
│   └── nginx.conf            ← Reverse proxy + SSL
├── mysql/
│   └── my.cnf                ← MySQL performance config
├── docker-compose.yml
├── deploy.sh
└── .env.example
```

---

## خطوات الـ Deploy على Hostinger VPS

### 1. اعمل حساب Bunny.net
1. روح [bunny.net](https://bunny.net) واعمل حساب
2. ابعت Storage Zone جديدة (اسمها `albda3-videos` مثلاً)
3. خد الـ API Key من Account Settings
4. خد اسم الـ Storage Zone والـ CDN URL

### 2. جهز الـ VPS
```bash
# اتصل بالـ VPS
ssh root@YOUR_VPS_IP

# حمّل الكود
git clone https://github.com/yourrepo/albda3.git /opt/albda3
cd /opt/albda3

# إعدادات Docker موجودة داخل مجلد backend
cd /opt/albda3/backend
cp .env.example .env
chmod 600 .env
nano .env
```

### 3. عبي الـ .env
```env
DB_NAME=almobde3
DB_USER=almobde3_app
DB_ROOT_PASS=كلمة_مرور_قوية_جداً
DB_PASS=كلمة_مرور_مختلفة_للمستخدم
JWT_SECRET=ناتج openssl rand -hex 32
FRONTEND_URL=https://yourdomain.com
ADMIN_EMAIL=admin@yourdomain.com
ADMIN_PASS=كلمة_مرور_قوية_جداً
BUNNY_API_KEY=مفتاح_API
BUNNY_STORAGE_ZONE=albda3-videos
BUNNY_STORAGE_HOST=storage.bunnycdn.com
BUNNY_CDN_URL=https://albda3-videos.b-cdn.net
BUNNY_CDN_TOKEN_KEY=مفتاح_التوقيع_من_Bunny
BUNNY_CDN_TOKEN_AUTH_ENABLED=true
OTP_DELIVERY_URL=https://your-otp-provider.example/send
OTP_DELIVERY_SECRET=سر_مزود_الرسائل
```

قبل النشر الفعلي، فعّل Advanced Token Authentication على Bunny، وجهّز مزود OTP حقيقي عبر HTTPS. سكربت النشر يرفض القيم التجريبية أو تعطيل حماية روابط الفيديو أو غياب مزود OTP. مفاتيح النسخ الاحتياطي تُحفظ منفصلة في `/etc/albda3/backup.env` باستخدام `backend/.env.backup.example`؛ لا تضعها في ملفات الواجهة أو Git.

### 4. شغّل
```bash
bash deploy.sh
```

صفحات HTML تستخدم `/api` على نفس النطاق تلقائياً؛ لا تعدّل عنوان API داخل كل صفحة.
يجب توفير شهادة TLS صالحة قبل تشغيل Nginx. ملف `backend/.env.example` هو القالب الفعلي الذي يستخدمه `deploy.sh`. لا ترفع `.env` إلى Git. راجع `PHASE26_DEPLOYMENT_FIXES.md`.


**تسليم OTP:** في الإنتاج يجب ضبط `OTP_DELIVERY_URL` و`OTP_DELIVERY_SECRET` على مزود SMS/Email موثوق عبر HTTPS؛ من دون ذلك سيرفض النظام إرسال أكواد التفعيل والاستعادة.

**النسخ الاحتياطي:** مفاتيح `BACKUP_ENCRYPTION_KEY` و`BACKUP_HMAC_KEY` تُحفظ منفصلة في `/etc/albda3/backup.env` وفق `backend/.env.backup.example`، ولا توضع في واجهة الموقع أو Git.

**حماية الفيديوهات (Phase 37):** فعّل **Token Authentication / Advanced Token Authentication** على Bunny Pull Zone أولاً، ثم ضع مفتاح التوقيع في `BUNNY_CDN_TOKEN_KEY` واضبط `BUNNY_CDN_TOKEN_AUTH_ENABLED=true`. لا تضبط المتغير إلى `true` قبل تفعيل الميزة فعلياً من لوحة Bunny؛ التطبيق يرفض إصدار روابط المشاهدة إذا لم يتوفر هذا التأكيد. الروابط الموقعة تصدر لمدة مرتبطة بمدة الدرس (من 20 دقيقة إلى 3 ساعات)، وتظل قابلة للمشاركة حتى انتهاء صلاحيتها؛ لا تعتبرها ربطاً دائماً بهوية الطالب.

**مهم:** لا تستخدم `drizzle-kit push` تلقائياً على قاعدة إنتاج موجودة. خذ نسخة احتياطية، وراجع ترتيب migrations وطبّقها بخطة ترحيل معتمدة قبل فتح الخدمة.

---

## API Endpoints

### Auth
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | /api/auth/register | تسجيل طالب جديد |
| POST | /api/auth/verify | تفعيل الحساب بالكود |
| POST | /api/auth/login | تسجيل الدخول |
| GET  | /api/auth/me | بياناتي |
| POST | /api/auth/change-password | تغيير كلمة المرور |

### Videos
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET  | /api/videos | قائمة الفيديوهات |
| GET  | /api/videos/:id/stream | رابط المشاهدة من Bunny |
| POST | /api/videos/:id/progress | تحديث التقدم |
| POST | /api/videos/admin/upload | رفع فيديو (Admin) |
| PUT  | /api/videos/admin/:id | تعديل (Admin) |
| DELETE | /api/videos/admin/:id | حذف (Admin) |

### Payments
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET  | /api/payments/my | سجل دفعاتي |
| GET  | /api/payments/status | حالة اشتراكي |
| POST | /api/payments/submit | إرسال إيصال الدفع |
| GET  | /api/payments/admin/all | كل الطلبات (Admin) |
| POST | /api/payments/admin/:id/accept | قبول (Admin) |
| POST | /api/payments/admin/:id/reject | رفض (Admin) |

### Admin Analytics
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | /api/admin/analytics | إحصائيات عامة |
| GET | /api/admin/analytics/videos | إحصائيات الفيديوهات |
| GET | /api/admin/users | كل الطلاب |
| GET | /api/admin/devices | الأجهزة المنتظرة |

---

## الـ Frontend API Client

```js
// تسجيل دخول
const { token, user } = await AlMbda3.Auth.login(email, pass, deviceId)

// جلب الفيديوهات
const { videos } = await AlMbda3.Videos.list('first')

// رفع إيصال دفع
const file = document.querySelector('input[type=file]').files[0]
await AlMbda3.Payments.submit(file, '01012345678')

// Admin: قبول اشتراك
await AlMbda3.Admin.approveDevice(deviceId)
await AlMbda3.Payments.adminAccept(paymentId)
```
