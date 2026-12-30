# Phase 17 — Parent Learning Progress

## Delivered
- Extended the existing parent student overview endpoint with learning progress.
- Parent authorization is checked against the `student_parents` link before any student data is returned.
- Returns ready lessons for the student's registered stage, server-recorded watched seconds, completion state, and last activity.
- Returns aggregate lesson counts and completion percentage.
- Added a lesson progress table and summary metrics to `parent.html`.
- Existing exam attempts, subscriptions, and payment summary remain available.

## Data integrity and privacy
- Progress is read from server-side `video_views`; no client-provided completion flag is accepted.
- Only videos in the student's stage with `status='ready'` are included.
- The parent must have an active student-parent link for the requested student; otherwise the endpoint returns 403.
- Lesson completion is a viewing-progress indicator, not evidence of mastery.

## Checks performed
- TypeScript syntax transpilation: 21/21 backend source files passed.
- Inline JavaScript syntax checks: student, teacher, parent, board, and library pages passed.
- ZIP integrity check passed.

## Not verified
- Full TypeScript typecheck/build with installed dependencies.
- MySQL migration/schema execution or live database compatibility.
- Authenticated API integration tests and browser end-to-end tests.
- Production deployment.
