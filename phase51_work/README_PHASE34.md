# ALMOBDE3 — Phase 34

This release hardens payment submission and monthly subscription activation against concurrent requests, makes payment notifications transactional with decisions, and validates monthly price configuration.

See `PHASE34_PAYMENT_HARDENING.md` for exact changes, validation results, deployment notes, and remaining limitations.

No database migration is required for this phase. Ensure MySQL uses InnoDB and migration `0006_payment_receipt_hash.sql` has been applied.
