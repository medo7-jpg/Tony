# Phase 19 — Student/Teacher Messaging

## Scope delivered

- Extended the existing `questions` Q&A records into persistent conversation threads; no duplicate conversation root table was introduced.
- Added `qa_messages` for follow-up messages with sender identity/role, message text, optional attachment metadata, read timestamp, and chronological index.
- Added student endpoints to read and reply only to a question owned by the authenticated student.
- Added teacher endpoints to read conversation history only for authenticated admins; existing `/qa/admin/:id/reply` now also appends a message while preserving legacy `adminReply`, `replyImage`, `replyAudio`, and `status` fields for compatibility.
- Student UI can open a thread, read message history, and send text plus one attachment.
- Teacher UI displays conversation history in the existing Q&A reply panel.
- New-question, student-follow-up, and teacher-reply events create targeted `info` notifications for admin/student recipients.
- Follow-up attachments accept image, PDF, or audio MIME types and are limited to 8 MiB per file.

## Database

Apply `database/migrations/0012_qa_conversation_messages.sql` before using the new conversation endpoints. The migration creates `qa_messages`; existing questions and replies remain intact.

## API additions

- `GET /api/qa/:id/messages` — owning student only.
- `POST /api/qa/:id/messages` — owning student only; JSON `{ "text": "..." }` or multipart `text` plus optional `file`.
- `GET /api/qa/admin/:id/messages` — admin only.
- Existing `POST /api/qa/admin/:id/reply` — still supported; additionally persists the teacher reply as a conversation message.

## Security notes / limitations

- Ownership is checked against `questions.userId` on every student thread read/write. Admin history is protected by `requireAdmin`.
- Attachment MIME type and size are checked for new follow-up messages. The legacy initial-question and legacy admin-reply upload handlers retain their earlier upload behavior and should receive the same validation in a later hardening pass.
- Attachments use the existing Bunny CDN upload helper, which returns CDN URLs. This is not private object storage or expiring signed download access; do not upload highly sensitive documents until private delivery is configured.
- Historical replies created before this migration remain visible in the existing Q&A card fields, but are not backfilled into `qa_messages`.
- Notification rows are created per admin account; the teacher dashboard currently receives these through the shared notifications API, but a dedicated teacher notification bell is not part of this phase.
- PDF/audio/image attachment rendering depends on browser support and the configured Bunny CDN.

## Verification performed

- `node --check` passed for all 5 HTML pages' inline scripts.
- TypeScript `transpileModule` syntax pass: 21/21 source files, zero syntax diagnostics.
- ZIP integrity checked after packaging.

## Not verified

- Full `tsc --noEmit` / production build: dependencies are not installed in this working copy (`node_modules` absent); no claim of full type-check success.
- MySQL migration execution, live API integration, Bunny upload credentials, browser end-to-end behavior, and production deployment were not run.
