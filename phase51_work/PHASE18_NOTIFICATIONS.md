# Phase 18 — Notification Center

## Delivered
- Added authenticated `POST /api/notifications/read-all` to mark only the current account's visible unread notifications as read.
- Kept per-notification read authorization checks and the existing notification listing/unread count.
- Payment acceptance now creates a success notification for the student after the payment/subscription transaction succeeds.
- Payment rejection now creates a warning notification with the teacher's optional note.
- Creating an exam sends a notification to currently registered students in the exam's stage.
- A lesson-completion notification is created only when a stored video view changes from incomplete to complete, avoiding repeated completion notices on subsequent progress pings.
- Added a notification center to the student page and parent portal, including unread count, individual read action, and mark-all-read action.

## Security and behavior
- Notifications are delivered to user IDs on the server; clients cannot choose another recipient.
- Parent accounts see only notifications addressed to their own account (not the linked student's private notifications).
- Exam notices are generated from the stage on the server and sent to enrolled student accounts.
- Completion notifications use the existing server-side video completion threshold and stored `video_views` state; this is a viewing-progress signal, not proof of mastery.
- No new database table or migration is required; this phase uses the existing `notifications` table from migration `0005_phase6_notifications.sql`.

## Checks performed
- Inline JavaScript syntax checks passed for student, parent, teacher, board, and library pages.
- TypeScript transpile syntax check passed for all 21 backend source files.
- ZIP archive integrity check passed after packaging.

## Not verified
- Full TypeScript typecheck/build: blocked because `@types/node` is not installed. `npm ci` did not complete within the available execution window.
- MySQL integration, authenticated API tests, browser end-to-end tests, and production deployment were not run.
