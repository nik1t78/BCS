# Phase 60 — Attendance, lateness and no-show tracking

## Scope

- Organizer, moderator and administrator can record a participant as attended, late, no-show or excused.
- Each record can include a short note (up to 500 characters).
- Participants can read the attendance summary for meetings they belong to; only authorized managers can change it.
- Every actual change is written to the existing meeting history as `attendance_updated`, including previous and new values.
- The API rejects IDs that are not in the meeting participant list and limits a bulk update to 100 records.
- A unique database key prevents duplicate attendance rows for one participant and meeting.

## API

- `GET /api/meetings/{meeting}/attendance`
- `PUT /api/meetings/{meeting}/attendance` with `records: [{ user_id, status, note? }]`

Statuses: `attended`, `late`, `no_show`, `excused`.

## Safety

The migration only creates `meeting_attendance`; it does not rewrite meeting, user, or room data. It is additive and has a rollback that drops only the new table.

## Verification

CI runs PHP syntax validation, the attendance authorization smoke test, Laravel route discovery and the full Docker runtime smoke suite.
