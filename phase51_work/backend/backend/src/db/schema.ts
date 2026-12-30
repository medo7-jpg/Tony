import {
  mysqlTable, varchar, int, boolean, text,
  timestamp, json, mysqlEnum, float, index,
  uniqueIndex
} from 'drizzle-orm/mysql-core'
import { relations } from 'drizzle-orm'

// ─────────────────────────────────────────────
// USERS (الطلاب)
// ─────────────────────────────────────────────
export const users = mysqlTable('users', {
  id:            varchar('id', { length: 36 }).primaryKey(),           // UUID
  name:          varchar('name', { length: 100 }).notNull(),
  email:         varchar('email', { length: 150 }).notNull(),
  password:      varchar('password', { length: 255 }).notNull(),       // bcrypt hashed
  phone:         varchar('phone', { length: 20 }),
  guardianPhone: varchar('guardian_phone', { length: 20 }),
  stage:         mysqlEnum('stage', ['prep_1', 'prep_2', 'prep_3', 'sec_1', 'sec_2', 'sec_3']).notNull(),
  legacyStage:   varchar('legacy_stage', { length: 20 }), // preserves the pre-v2 value during migration
  guardianName:  varchar('guardian_name', { length: 100 }),
  section:       varchar('section', { length: 10 }),                   // الشعبة
  verified:      boolean('verified').default(false).notNull(),
  sessionVersion: int('session_version').default(0).notNull(), // Increment to revoke every previously issued JWT
  verifyCode:    varchar('verify_code', { length: 64 }), // SHA-256 hash; never store OTP in plaintext
  verifyCodeExpiresAt: timestamp('verify_code_expires_at'),
  verifyCodeAttempts: int('verify_code_attempts').default(0).notNull(),
  passwordResetCode: varchar('password_reset_code', { length: 64 }),
  passwordResetExpiresAt: timestamp('password_reset_expires_at'),
  passwordResetAttempts: int('password_reset_attempts').default(0).notNull(),
  verifyLockedUntil: timestamp('verify_locked_until'),
  passwordResetLockedUntil: timestamp('password_reset_locked_until'),
  loginFailedAttempts: int('login_failed_attempts').default(0).notNull(),
  loginLockedUntil: timestamp('login_locked_until'),
  paidMonth:     varchar('paid_month', { length: 7 }),                 // "2024-11"
  role:          mysqlEnum('role', ['student', 'parent', 'admin']).default('student').notNull(),
  avatarUrl:     varchar('avatar_url', { length: 500 }),
  joinedAt:      timestamp('joined_at').defaultNow().notNull(),
  updatedAt:     timestamp('updated_at').defaultNow().onUpdateNow().notNull(),
}, (t) => ({
  emailIdx: uniqueIndex('email_idx').on(t.email),
  stageIdx: index('stage_idx').on(t.stage),
}))

// ─────────────────────────────────────────────
// DEVICES (الأجهزة المصرح بها لكل طالب)
// ─────────────────────────────────────────────
export const devices = mysqlTable('devices', {
  id:        varchar('id', { length: 36 }).primaryKey(),
  userId:    varchar('user_id', { length: 36 }).notNull(),
  deviceId:  varchar('device_id', { length: 100 }).notNull(),           // browser fingerprint
  userAgent: varchar('user_agent', { length: 300 }),
  status:    mysqlEnum('status', ['pending', 'approved', 'rejected']).default('pending').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => ({
  userIdx: index('devices_user_idx').on(t.userId),
}))

// ─────────────────────────────────────────────
// VIDEOS (الفيديوهات — الملف على Bunny.net)
// ─────────────────────────────────────────────
export const videos = mysqlTable('videos', {
  id:          varchar('id', { length: 36 }).primaryKey(),
  title:       varchar('title', { length: 200 }).notNull(),
  description: text('description'),
  stage:       mysqlEnum('stage', ['prep_1', 'prep_2', 'prep_3', 'sec_1', 'sec_2', 'sec_3']).notNull(),
  section:     varchar('section', { length: 10 }),
  subjectId:   varchar('subject_id', { length: 36 }),
  order:       int('order').default(0).notNull(),
  // Bunny.net data
  bunnyId:     varchar('bunny_id', { length: 200 }),                    // Bunny video GUID
  bunnyUrl:    varchar('bunny_url', { length: 500 }),                   // CDN URL
  thumbnail:   varchar('thumbnail', { length: 500 }),
  duration:    int('duration').default(0),                              // seconds
  fileSize:    varchar('file_size', { length: 30 }),                    // "250 MB"
  status:      mysqlEnum('status', ['uploading', 'processing', 'ready', 'error']).default('uploading').notNull(),
  isPaid:      boolean('is_paid').default(true).notNull(),              // مجاني أم مدفوع
  createdAt:   timestamp('created_at').defaultNow().notNull(),
  updatedAt:   timestamp('updated_at').defaultNow().onUpdateNow().notNull(),
}, (t) => ({
  stageIdx: index('videos_stage_idx').on(t.stage),
  orderIdx: index('videos_order_idx').on(t.order),
}))

// ─────────────────────────────────────────────
// VIDEO VIEWS (مشاهدات الفيديو لكل طالب)
// ─────────────────────────────────────────────
export const videoViews = mysqlTable('video_views', {
  id:          varchar('id', { length: 36 }).primaryKey(),
  userId:      varchar('user_id', { length: 36 }).notNull(),
  videoId:     varchar('video_id', { length: 36 }).notNull(),
  watchedSecs: int('watched_secs').default(0).notNull(),               // وقت المشاهدة
  completed:   boolean('completed').default(false).notNull(),
  lastWatchAt: timestamp('last_watch_at').defaultNow().notNull(),
}, (t) => ({
  userVideoIdx: uniqueIndex('user_video_idx').on(t.userId, t.videoId),
  userActivityIdx: index('video_views_user_activity_idx').on(t.userId, t.lastWatchAt),
  videoCompletionIdx: index('video_views_video_completed_idx').on(t.videoId, t.completed),
}))

// ─────────────────────────────────────────────
// PAYMENTS (طلبات الدفع والاشتراكات)
// ─────────────────────────────────────────────
export const payments = mysqlTable('payments', {
  id:          varchar('id', { length: 36 }).primaryKey(),
  userId:      varchar('user_id', { length: 36 }).notNull(),
  month:       varchar('month', { length: 7 }).notNull(),              // "2024-11"
  amount:      float('amount').notNull(),
  phone:       varchar('phone', { length: 20 }),
  receiptUrl:  varchar('receipt_url', { length: 500 }),                // صورة الإيصال على Bunny
  receiptHash: varchar('receipt_hash', { length: 64 }),                 // prevents exact proof reuse
  status:      mysqlEnum('status', ['pending', 'accepted', 'rejected']).default('pending').notNull(),
  adminNote:   varchar('admin_note', { length: 300 }),
  createdAt:   timestamp('created_at').defaultNow().notNull(),
  updatedAt:   timestamp('updated_at').defaultNow().onUpdateNow().notNull(),
}, (t) => ({
  userIdx:  index('payments_user_idx').on(t.userId),
  monthIdx: index('payments_month_idx').on(t.month),
  receiptHashUnique: uniqueIndex('payments_receipt_hash_unique').on(t.receiptHash),
}))

// ─────────────────────────────────────────────
// EXAMS (الامتحانات)
// ─────────────────────────────────────────────
export const exams = mysqlTable('exams', {
  id:          varchar('id', { length: 36 }).primaryKey(),
  title:       varchar('title', { length: 200 }).notNull(),
  stage:       mysqlEnum('stage', ['prep_1', 'prep_2', 'prep_3', 'sec_1', 'sec_2', 'sec_3']).notNull(),
  timeMin:     int('time_min').default(30).notNull(),
  linkedVideo: varchar('linked_video', { length: 36 }),
  subjectId:   varchar('subject_id', { length: 36 }),               // subject id
  section:     varchar('section', { length: 7 }),                    // YYYY-MM content month
  order:       int('order').default(0).notNull(),
  totalPts:    int('total_pts').default(0).notNull(),
  questions:   json('questions').notNull(),                            // array of questions
  createdAt:   timestamp('created_at').defaultNow().notNull(),
  updatedAt:   timestamp('updated_at').defaultNow().onUpdateNow().notNull(),
}, (t) => ({
  stageIdx: index('exams_stage_idx').on(t.stage),
  subjectMonthOrderIdx: index('exams_subject_month_order_idx').on(t.subjectId, t.section, t.order),
}))

// ─────────────────────────────────────────────
// EXAM RESULTS (نتائج الامتحانات)
// ─────────────────────────────────────────────
export const examResults = mysqlTable('exam_results', {
  id:        varchar('id', { length: 36 }).primaryKey(),
  userId:    varchar('user_id', { length: 36 }).notNull(),
  examId:    varchar('exam_id', { length: 36 }).notNull(),
  score:     int('score').notNull(),
  totalPts:  int('total_pts').notNull(),
  pct:       float('pct').notNull(),
  passed:    boolean('passed').notNull(),
  answers:   json('answers'),                                          // إجابات الطالب
  takenAt:   timestamp('taken_at').defaultNow().notNull(),
}, (t) => ({
  userIdx:     index('results_user_idx').on(t.userId),
  examIdx:     index('results_exam_idx').on(t.examId),
}))

// ─────────────────────────────────────────────
// SUBJECTS (مواد مستقلة داخل كل مرحلة)
// ─────────────────────────────────────────────
export const subjects = mysqlTable('subjects', {
  id:        varchar('id', { length: 36 }).primaryKey(),
  stage:     mysqlEnum('stage', ['prep_1', 'prep_2', 'prep_3', 'sec_1', 'sec_2', 'sec_3']).notNull(),
  name:      varchar('name', { length: 100 }).notNull(),
  active:    boolean('active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => ({ stageIdx: index('subjects_stage_idx').on(t.stage) }))

// ─────────────────────────────────────────────
// PARENT LINKS (ولي أمر مستقل مرتبط بطلاب)
// ─────────────────────────────────────────────
export const studentParents = mysqlTable('student_parents', {
  id:        varchar('id', { length: 36 }).primaryKey(),
  studentId: varchar('student_id', { length: 36 }).notNull(),
  parentId:  varchar('parent_id', { length: 36 }).notNull(),
  relation:  varchar('relation', { length: 30 }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => ({
  studentIdx: index('student_parents_student_idx').on(t.studentId),
  parentIdx: index('student_parents_parent_idx').on(t.parentId),
  uniqueLink: uniqueIndex('student_parent_unique').on(t.studentId, t.parentId),
}))

// ─────────────────────────────────────────────
// SUBSCRIPTIONS (الاشتراكات الشهرية المعتمدة)
// ─────────────────────────────────────────────
export const subscriptions = mysqlTable('subscriptions', {
  id:        varchar('id', { length: 36 }).primaryKey(),
  userId:    varchar('user_id', { length: 36 }).notNull(),
  month:     varchar('month', { length: 7 }).notNull(),
  status:    mysqlEnum('status', ['pending', 'active', 'expired', 'cancelled']).default('pending').notNull(),
  paymentId: varchar('payment_id', { length: 36 }),
  startsAt:  timestamp('starts_at'),
  endsAt:    timestamp('ends_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => ({
  userMonthIdx: uniqueIndex('subscription_user_month_unique').on(t.userId, t.month),
  statusIdx: index('subscription_status_idx').on(t.status),
}))

// ─────────────────────────────────────────────
// EXAM ATTEMPTS (كل محاولة محفوظة، ناجحة أو راسبة)
// ─────────────────────────────────────────────
export const examAttempts = mysqlTable('exam_attempts', {
  id:          varchar('id', { length: 36 }).primaryKey(),
  userId:      varchar('user_id', { length: 36 }).notNull(),
  examId:      varchar('exam_id', { length: 36 }).notNull(),
  attemptNo:   int('attempt_no').notNull(),
  score:       int('score').notNull(),
  totalPts:    int('total_pts').notNull(),
  pct:         float('pct').notNull(),
  passed:      boolean('passed').notNull(),
  answers:     json('answers'),
  examSnapshot: json('exam_snapshot'), // immutable question/title snapshot at submission time
  takenAt:     timestamp('taken_at').defaultNow().notNull(),
}, (t) => ({
  userExamIdx: index('attempts_user_exam_idx').on(t.userId, t.examId),
  examIdx: index('attempts_exam_idx').on(t.examId),
  attemptNoIdx: uniqueIndex('attempts_user_exam_no_unique').on(t.userId, t.examId, t.attemptNo),
  userTakenIdx: index('attempts_user_taken_idx').on(t.userId, t.takenAt),
  examTakenIdx: index('attempts_exam_taken_idx').on(t.examId, t.takenAt),
}))

// ─────────────────────────────────────────────
// Q&A (أسئلة الطلاب والردود)
// ─────────────────────────────────────────────
export const questions = mysqlTable('questions', {
  id:          varchar('id', { length: 36 }).primaryKey(),
  userId:      varchar('user_id', { length: 36 }).notNull(),
  videoId:     varchar('video_id', { length: 36 }),
  text:        text('text'),
  imageUrl:    varchar('image_url', { length: 500 }),
  audioUrl:    varchar('audio_url', { length: 500 }),                  // على Bunny
  status:      mysqlEnum('status', ['pending', 'answered']).default('pending').notNull(),
  adminReply:  text('admin_reply'),
  replyAudio:  varchar('reply_audio', { length: 500 }),
  replyImage:  varchar('reply_image', { length: 500 }),
  createdAt:   timestamp('created_at').defaultNow().notNull(),
  repliedAt:   timestamp('replied_at'),
}, (t) => ({
  userIdx:   index('qa_user_idx').on(t.userId),
  statusIdx: index('qa_status_idx').on(t.status),
}))

// Messages belonging to an existing student question/conversation.
export const qaMessages = mysqlTable('qa_messages', {
  id: varchar('id', { length: 36 }).primaryKey(),
  questionId: varchar('question_id', { length: 36 }).notNull(),
  senderId: varchar('sender_id', { length: 36 }).notNull(),
  senderRole: mysqlEnum('sender_role', ['student', 'admin']).notNull(),
  body: text('body'),
  attachmentUrl: varchar('attachment_url', { length: 500 }),
  attachmentType: mysqlEnum('attachment_type', ['image', 'pdf', 'audio']).default('image'),
  readAt: timestamp('read_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => ({
  conversationIdx: index('qa_messages_conversation_idx').on(t.questionId, t.createdAt),
  senderIdx: index('qa_messages_sender_idx').on(t.senderId),
}))

// ─────────────────────────────────────────────
// EDIT REQUESTS (طلبات تعديل البيانات)
// ─────────────────────────────────────────────
export const editRequests = mysqlTable('edit_requests', {
  id:        varchar('id', { length: 36 }).primaryKey(),
  userId:    varchar('user_id', { length: 36 }).notNull(),
  field:     varchar('field', { length: 100 }).notNull(),
  reason:    text('reason'),
  status:    mysqlEnum('status', ['pending', 'approved', 'rejected']).default('pending').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// ─────────────────────────────────────────────
// OFFERS (العروض والإشعارات)
// ─────────────────────────────────────────────
export const offers = mysqlTable('offers', {
  id:        varchar('id', { length: 36 }).primaryKey(),
  title:     varchar('title', { length: 200 }).notNull(),
  details:   text('details'),
  discount:  int('discount').default(0),                              // نسبة الخصم %
  validUntil: varchar('valid_until', { length: 20 }),
  active:    boolean('active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// ─────────────────────────────────────────────
// PLATFORM CONFIG (إعدادات المنصة)
// ─────────────────────────────────────────────
export const config = mysqlTable('config', {
  key:       varchar('key', { length: 100 }).primaryKey(),
  value:     text('value').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().onUpdateNow().notNull(),
})


// ─────────────────────────────────────────────
// NOTIFICATIONS (إشعارات المستخدمين)
// ─────────────────────────────────────────────
export const notifications = mysqlTable('notifications', {
  id: varchar('id', { length: 36 }).primaryKey(),
  userId: varchar('user_id', { length: 36 }),
  stage: mysqlEnum('stage', ['prep_1', 'prep_2', 'prep_3', 'sec_1', 'sec_2', 'sec_3']),
  title: varchar('title', { length: 180 }).notNull(),
  body: text('body').notNull(),
  kind: mysqlEnum('kind', ['info', 'success', 'warning', 'payment', 'lesson']).default('info').notNull(),
  readAt: timestamp('read_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => ({
  userIdx: index('notifications_user_idx').on(t.userId),
  stageIdx: index('notifications_stage_idx').on(t.stage),
  createdIdx: index('notifications_created_idx').on(t.createdAt),
}))


// Per-user read receipts for shared and stage notifications.
export const notificationReads = mysqlTable('notification_reads', {
  id: varchar('id', { length: 36 }).primaryKey(),
  notificationId: varchar('notification_id', { length: 36 }).notNull(),
  userId: varchar('user_id', { length: 36 }).notNull(),
  readAt: timestamp('read_at').defaultNow().notNull(),
}, (t) => ({
  userNotificationUnique: uniqueIndex('notification_read_user_unique').on(t.userId, t.notificationId),
  notificationIdx: index('notification_read_notification_idx').on(t.notificationId),
  userReadIdx: index('notification_read_user_read_idx').on(t.userId, t.readAt),
}))


// ─────────────────────────────────────────────
// STUDENT ACTIVITY AUDIT (automatic platform events only)
// ─────────────────────────────────────────────
export const studentActivityEvents = mysqlTable('student_activity_events', {
  id: varchar('id', { length: 36 }).primaryKey(),
  userId: varchar('user_id', { length: 36 }).notNull(),
  eventType: mysqlEnum('event_type', ['login', 'logout', 'video_started', 'video_completed', 'exam_started', 'exam_submitted']).notNull(),
  entityId: varchar('entity_id', { length: 36 }),
  entityTitle: varchar('entity_title', { length: 200 }),
  metadata: json('metadata'),
  occurredAt: timestamp('occurred_at').defaultNow().notNull(),
}, (t) => ({ userTimeIdx: index('activity_user_time_idx').on(t.userId, t.occurredAt), typeTimeIdx: index('activity_type_time_idx').on(t.eventType, t.occurredAt) }))

export const videoWatchSessions = mysqlTable('video_watch_sessions', {
  id: varchar('id', { length: 36 }).primaryKey(),
  userId: varchar('user_id', { length: 36 }).notNull(),
  videoId: varchar('video_id', { length: 36 }).notNull(),
  startedAt: timestamp('started_at').defaultNow().notNull(),
  lastHeartbeatAt: timestamp('last_heartbeat_at').defaultNow().notNull(),
  endedAt: timestamp('ended_at'),
  watchedSecs: int('watched_secs').default(0).notNull(),
}, (t) => ({ userStartedIdx: index('video_session_user_started_idx').on(t.userId, t.startedAt), videoStartedIdx: index('video_session_video_started_idx').on(t.videoId, t.startedAt) }))

// ─────────────────────────────────────────────
// RELATIONS
// ─────────────────────────────────────────────
export const usersRelations = relations(users, ({ many }) => ({
  devices:      many(devices),
  payments:     many(payments),
  videoViews:   many(videoViews),
  examResults:  many(examResults),
  questions:    many(questions),
  editRequests: many(editRequests),
}))

export const videosRelations = relations(videos, ({ many }) => ({
  views:     many(videoViews),
  questions: many(questions),
}))

export const examsRelations = relations(exams, ({ many }) => ({
  results: many(examResults),
}))

// Reverse sides. Without these, `with: { devices: true }` throws
// "There is not enough information to infer relation users.devices" (login 500).
export const devicesRelations = relations(devices, ({ one }) => ({
  user: one(users, { fields: [devices.userId], references: [users.id] }),
}))
export const paymentsRelations = relations(payments, ({ one }) => ({
  user: one(users, { fields: [payments.userId], references: [users.id] }),
}))
export const videoViewsRelations = relations(videoViews, ({ one }) => ({
  user:  one(users,  { fields: [videoViews.userId],  references: [users.id] }),
  video: one(videos, { fields: [videoViews.videoId], references: [videos.id] }),
}))
export const examResultsRelations = relations(examResults, ({ one }) => ({
  user: one(users, { fields: [examResults.userId], references: [users.id] }),
  exam: one(exams, { fields: [examResults.examId], references: [exams.id] }),
}))
export const questionsRelations = relations(questions, ({ one }) => ({
  user:  one(users,  { fields: [questions.userId],  references: [users.id] }),
  video: one(videos, { fields: [questions.videoId], references: [videos.id] }),
}))
export const editRequestsRelations = relations(editRequests, ({ one }) => ({
  user: one(users, { fields: [editRequests.userId], references: [users.id] }),
}))



// ─────────────────────────────────────────────
// BOARD DOCUMENTS (سبورات المدرس والطالب)
// ─────────────────────────────────────────────
export const boardDocuments = mysqlTable('board_documents', {
  id: varchar('id', { length: 36 }).primaryKey(),
  ownerUserId: varchar('owner_user_id', { length: 36 }).notNull(),
  title: varchar('title', { length: 160 }).notNull(),
  stage: mysqlEnum('stage', ['prep_1', 'prep_2', 'prep_3', 'sec_1', 'sec_2', 'sec_3']).notNull(),
  subjectId: varchar('subject_id', { length: 36 }),
  videoId: varchar('video_id', { length: 36 }),
  visibility: mysqlEnum('visibility', ['private', 'stage']).default('private').notNull(),
  content: json('content').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().onUpdateNow().notNull(),
}, (t) => ({ ownerIdx: index('board_owner_idx').on(t.ownerUserId), stageIdx: index('board_stage_idx').on(t.stage) }))

// ─────────────────────────────────────────────
// LIBRARY RESOURCES (مكتبة ملفات PDF والمواد)
// ─────────────────────────────────────────────
export const libraryResources = mysqlTable('library_resources', {
  id: varchar('id', { length: 36 }).primaryKey(),
  title: varchar('title', { length: 180 }).notNull(),
  description: text('description'),
  stage: mysqlEnum('stage', ['prep_1', 'prep_2', 'prep_3', 'sec_1', 'sec_2', 'sec_3']).notNull(),
  subjectId: varchar('subject_id', { length: 36 }),
  section: varchar('section', { length: 7 }),
  order: int('order').default(0).notNull(),
  fileUrl: varchar('file_url', { length: 700 }).notNull(),
  fileName: varchar('file_name', { length: 255 }).notNull(),
  fileSize: int('file_size').default(0).notNull(),
  mimeType: varchar('mime_type', { length: 100 }).default('application/pdf').notNull(),
  active: boolean('active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => ({ stageIdx: index('library_stage_idx').on(t.stage), subjectIdx: index('library_subject_idx').on(t.subjectId), subjectMonthOrderIdx: index('library_subject_month_order_idx').on(t.subjectId, t.section, t.order) }))


// ─────────────────────────────────────────────
// EXAM SESSIONS (server-authoritative timed sessions)
// ─────────────────────────────────────────────
export const examSessions = mysqlTable('exam_sessions', {
  id:          varchar('id', { length: 36 }).primaryKey(),
  userId:      varchar('user_id', { length: 36 }).notNull(),
  examId:      varchar('exam_id', { length: 36 }).notNull(),
  status:      mysqlEnum('status', ['active', 'submitted', 'expired']).default('active').notNull(),
  startedAt:   timestamp('started_at').defaultNow().notNull(),
  expiresAt:   timestamp('expires_at').notNull(),
  submittedAt: timestamp('submitted_at'),
  createdAt:   timestamp('created_at').defaultNow().notNull(),
}, (t) => ({
  userExamIdx: index('exam_sessions_user_exam_idx').on(t.userId, t.examId),
  expiryIdx: index('exam_sessions_expiry_idx').on(t.status, t.expiresAt),
}))


// ─────────────────────────────────────────────
// STAFF PERMISSIONS & ADMIN AUDIT (Phase 25)
// ─────────────────────────────────────────────
export const staffUserPermissions = mysqlTable('staff_user_permissions', {
  id: varchar('id', { length: 36 }).primaryKey(),
  userId: varchar('user_id', { length: 36 }).notNull(),
  permission: varchar('permission', { length: 80 }).notNull(),
  grantedBy: varchar('granted_by', { length: 36 }).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => ({ userPermissionUnique: uniqueIndex('staff_user_permission_unique').on(t.userId, t.permission), userIdx: index('staff_permission_user_idx').on(t.userId) }))

export const adminAuditLogs = mysqlTable('admin_audit_logs', {
  id: varchar('id', { length: 36 }).primaryKey(),
  actorUserId: varchar('actor_user_id', { length: 36 }).notNull(),
  action: varchar('action', { length: 100 }).notNull(),
  targetType: varchar('target_type', { length: 80 }),
  targetId: varchar('target_id', { length: 100 }),
  details: json('details'),
  ipAddress: varchar('ip_address', { length: 45 }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (t) => ({ actorIdx: index('admin_audit_actor_idx').on(t.actorUserId, t.createdAt), targetIdx: index('admin_audit_target_idx').on(t.targetType, t.targetId), createdIdx: index('admin_audit_created_idx').on(t.createdAt) }))
