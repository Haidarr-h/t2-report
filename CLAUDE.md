# t2-report

Tooling to replace the manual shift handover (HO) for an L2 application / production support team (T2).

## Context

- The team runs 3 shifts (WIB):
  - Shift 1: 07:00–15:00
  - Shift 2: 15:00–23:00
  - Shift 3: 23:00–07:00
- At every shift change, the outgoing shift posts a free-text handover message to the incoming shift.
- Issues come from monitoring alerts and email threads with app owners, infra teams (e.g. WCT, T3), and the customer. Most have an incident ticket ID (`INCM-YYYYMMDD-NNNNNNNN`), and some have a CRQ (`CRQ0000000xxxxx`), a RADAR number (`RADAR #nnnnn`), or a Jira key (e.g. `DTH-52`).

## Current handover format (manual)

A plain-text message with these sections:

1. **Reminder / Standstill / Pending**: long-running items that wait on other teams.
2. **HO**: active items, numbered. Each one is:
   - A title line, usually the email subject: `[Tag] Summary | INCM-...`. Tags include `[Alert]`, `[Action Required]`, `[Finding(s)]`, `[Error]`, `[RCA]`, `[Confirmation]`, `[Investigation]`, `[Recommendation]` and `[RADAR #n]`.
   - Progress notes as `> ...` lines, appended over time. Dates are written inconsistently (`8/12`, `07 Des`, `20 Nov`, `30 Nov |`) or left out.
3. **Recurring tasks**: TKPI / SKPI / TPS justification, the weekly Capacity Index justification, and checking alarms for true or false positives.
4. **Announcements / notes**: mitigations, upcoming events, meetings, access requests.
5. **Process notes**: items in a "monitor / waiting for reply / in progress / being checked by another team" state can move to the T2 incident report doc, so they stay tracked but leave the HO list. A Google Sheet "Parsing Report Incident T2" auto-syncs at 07:20, 15:20 and 23:20, and has a manual "Sync Sekarang" button.

Notes are a mix of Bahasa Indonesia and English.

## Problems to solve

- **It is fully manual.** Each shift copies the list forward and edits it by hand, so items get forgotten or dropped.
- **No metadata.** Notes have no reliable timestamp, no author, and no shift, so you cannot tell who wrote a note or how old it is.
- **Unclear status.** It is hard to see whether an item is waiting on us, on the app owner, or on another team, or whether it can be closed.
- **Duplicated, noisy history.** The same note is often repeated in reworded form, and the list keeps growing.
- **Missed emails.** New or updated email threads (replies from app owners, new alerts) are not reliably caught, so follow-ups slip. Items with no activity for more than 48h need a follow-up.

## Goals (direction, not final)

- Keep a structured record per item: ticket ID, title, category, owner/team it is waiting on, status, and last-updated time.
- Give every note an author, a shift and a timestamp, appended to the log instead of rewritten.
- Generate the shift HO message automatically from that record.
- Cross-check against the mailbox for new threads and replies, and flag stale items (>48h without follow-up).
- Auto-archive items in passive states to the T2 incident report, while keeping them trackable.

## Current scope (decided 2026-12-08, updated 2026-12-09)

The user wants the app **as simple as possible**. The layout has a sidebar with five menus (styled like the team's other internal tool):
- **Dashboard:** stat cards (open, needs follow-up, needs ack, pending, closed this month), latest updates, needs-follow-up list.
- **Work items:** a table of issues (search also covers written updates, `searchNotes`), with tabs Open / Pending / Needs follow-up / Needs ack / Raised by me / Closed / All. The Closed tab has a month filter (`#work-items/closed/this-month`).
- **Support deploy:** deployments that shift 1 collects, shift 2 passes on and shift 3 executes (`deploys` tab; `Deploy` in `lib/types.ts`). A form takes the CRQ / SR number, related email, additional notes and execution date (WIB date). Tabs Open and Closed: a deployment is closed only once it has a result (`isDeployClosed` in `lib/selectors.ts`). Once its shift 3 is over (07:00 the next day) without one, it stays open, and in the HO text, as "Needs result" (`needsResult`). Results: success, success with note, failed (note required), canceled (`setDeployOutcome`), or rescheduled (`rescheduleDeploy`: moves the date, clears the result, logs the move in the notes, so it is open again). Open deployments are added to the HO text under "Support Deployment :" (soonest first).
- **Team schedule** (`components/Schedule.tsx`, added 2026-12-11): week view (Mon–Sun) of who works which shift (S1/S2/S3 and Office), from the `schedule` tab (`ShiftRow` in `lib/types.ts`; `peopleOn`, `isOffDay`, `weekOf`, `sameName` in `lib/selectors.ts`). Rows are `id` (`date|shift|name`), `date` (YYYY-MM-DD), `shift` (`S1|S2|S3|OFFICE`), `name`, `status` (`''` or `leave`: in the team for that day but on vacation, shown in red, not counted as working; `leaveOn`, `workingOn`), plus `updated_by` / `updated_at`; a name of `OFF` means that shift is off that day, no row means no data. It is edited in the app (anyone signed in; no roles): the **Edit** button makes each cell clickable (`ScheduleDialog.tsx`: the shift's team is listed, tick who is on leave, ✕ removes someone for a swap, add another name, mark OFF, clear; `setShiftPeople` in `lib/ops.ts`), and **Generate next week** (`generateNextWeek`) fills the following week by the rotation (leave marks don't carry over). The teams rotate weekly S1 → S3 → S2 → S1 (`ROTATE_TO`), Mon–Fri; the weekend follows the new week's teams (Saturday only S2, Sunday only S1, the rest OFF); Change and Problem Management are not tracked (the team doesn't need them); the `OFFICE` row is not generated. **Clear all** (edit mode, `clearSchedule`) deletes the whole schedule after a confirmation, e.g. before a fresh import. **Remove person** (edit mode, `removePerson`) takes a name out from today on. **Import CSV** (edit mode, `importSchedule`) adds rows from a CSV with columns `date`, `shift`, `name` and optional `status`: existing rows are kept (but get marked `leave` if the file says so), `CM`/`PM` rows are ignored, bad rows are counted. The first data came from the team's rotation planner Excel file this way. It holds real names, so it lives only in the sheet (never commit it). Names are plain, and long ones are shortened to fit one line, adaptively (`shortName` with a `fits` test from `useCellFit` in `Schedule.tsx`, which measures the real column width: trailing words become initials only as far as needed, so wide screens show full names and narrow ones "Muhammad F. K."; the full name is the tooltip); only people on leave are marked (red). `sameName` in `lib/selectors.ts` (a shorter name matches a longer one if it has 2+ words that all appear in it) is kept but not used by the page. Two people editing the same shift: `saveShift` merges per person and throws `ConflictError` for the same person. Clear all asks to type DELETE.
- **Notes:** one shared free-text page for handover items that are not issues (CRQ, reminders). Stored in the `extra_notes` tab (one row, id `ho-extra`, saved with `setExtra`) and appended to the end of the HO text.
- **Export HO** (top bar button): copy the HO text in the old format (Pending section, then HO, latest 1/3/all updates per issue; the shift is automatic: the running one, or in its first 30 minutes the one that just ended (`handoverShift`), with an override for a later export; issues closed during that shift are listed under "Closed this shift"; `[NEW]` / `[UPDATED]` marks what changed since that shift started, `changeMark`, can be switched off), or download an Excel file (sheets HO, Pending, Closed since a date, Timeline). Logic in `lib/export.ts`; the Excel library (`write-excel-file`) is loaded only on download.

The issue flow (statuses `open`, `pending`, `closed`):
- **New issue:** email subject, ticket no., raised by. If the ticket was closed before, it offers to reopen that issue instead. Creating it counts as its first ack.
- **Issue view:** add a timeline update (with author; quick texts come from `lib/quick.ts`), edit subject or ticket.
- **Pending** = waiting on someone outside T2 (app owner, infra, vendor, a deployment). Setting it needs a free-text reason, an optional "remind me at" date and time (`pending_reason`, `remind_at` YYYY-MM-DD, `remind_time` HH:mm WIB) and an optional "no follow-up (takedown)" flag (`follow_up = none`). Pending → back to open, or straight to closed.
- **Closed** = the ticket is done. Only closed issues can be reopened. While closed, the details (subject, ticket, raised by) can still be corrected, but the timeline is locked: no new, edited or deleted entries.
- **Needs ack** (`needsAck` in `lib/selectors.ts`): every shift rechecks the mailbox of every open issue (not pending, not closed) and presses Ack in the issue view (`acked_at`, `acked_by` on the issue; `ackItem` in `lib/ops.ts`; no timeline entry, and it doesn't reset the 48h follow-up clock). The ack window opens 1h before each shift ends (06:00, 14:00, 22:00 WIB, `ackWindowStart` in `lib/shift.ts`); an issue needs an ack until it is acked at or after the latest window start. Shown as a Dashboard panel under Needs follow-up and a Work items tab.
- **Needs follow-up** (`followUp` in `lib/selectors.ts`): pending with a remind date is quiet until that date (and time, else 00:00), then flagged until someone adds an update after it. Pending with `follow_up = none` is otherwise never flagged. Everything else (open, or pending without that flag) is flagged after 48h without an update. Only written updates count (`last_activity_at`): editing the subject, ticket or raised-by doesn't, and going back to open or reopening counts from the newest written update. Setting an issue to pending without a remind date restarts the 48h; changing the reason later doesn't.
- **Notifications** (`lib/notify.ts`): an on/off switch in the sidebar, per browser. Shows a browser notification when a reminder becomes due. Only works while the app is open in a tab.
- **Session expiry**: the Google token lasts about an hour. `renewSoon` (`lib/google.ts`) renews it when under 10 minutes are left, on a click (it opens a popup, so never on a timer or while typing), for the same account only. If that fails, the page stays open with a "Sign in again" bar (`components/SessionBar.tsx`), so typed text isn't lost. Only the same account is accepted there. Signing in again in one tab covers the other tabs (`watchOtherTabs`). Losing access to the Sheet while working only shows an error.
- **Two people editing the same thing** (`lib/merge.ts`): a form passes the values it started from (`base`) to the op. Edits to different fields are both kept; the same field throws `ConflictError`, shown as a popup (`components/ConflictDialog.tsx`: keep mine / use theirs / go back). New forms that edit existing data should do the same. Adding a ticket that a teammate just added asks first (`DuplicateError`). Forms that add something pick its id once, so saving again after a lost connection doesn't add it twice.
- **Deleting** asks first (`ConfirmDialog` in `Modal.tsx`) and leaves a record. A timeline entry: an automatic entry says who deleted whose entry, without the text. A deployment: its outcome becomes `deleted`, so it moves to the Closed tab with who and when, and can be restored.
- **Failed saves** are shown inside the open popup (`saveError` in the context).
- **Layout** (the Responsive block, kept last in `styles.css`): sidebar down to 961px; below that a bottom menu; at 700px and below, tables become cards and popups fill the screen. Text in the accent color uses `--accent-text` and primary buttons `--primary`, for contrast.
- **Popups** all use `components/Modal.tsx` (focus stays inside, Esc closes, asks "Discard changes?" when there is unsaved text). Build new ones on it. For "are you sure?" use its `ConfirmDialog`, never the browser's `confirm()` or `alert()` (the browser tests fail on those).

This came from the lead's "HO Desk" spec (2026-12-09). From it, only Pending (the lead's "parked") and the export were taken. The Next.js/Supabase stack, roles/admin, API tokens, tags, sections, shift notes and info page were not; for Claude Code access, reading the Google Sheet with the person's own Google access was preferred over app tokens. Recurring tasks and announcements stay removed. Don't add them back unless asked.

## Tech

- React (Vite + TypeScript), standard layout at the repo root (`src/`). There is no backend, by the user's choice: keep it simple first.
- Storage is the **"T2 Report" Google Sheet**, with tabs `issues`, `timeline`, `extra_notes`, `deploys` and `schedule`; the columns come from `TABLES` in `lib/types.ts`. It is read and written from the browser with each user's own Google OAuth token (`lib/google.ts`, Google Identity Services token flow, scope `spreadsheets`). The OAuth app is "Internal" to the company Workspace. `lib/store.ts`'s `sheetsStore` re-reads, applies the change, then writes only the changed rows (`diffRows`), in one all-or-nothing `batchUpdate`: changed cells in place, appends, and deletes by writing `#deleted` in the row's id (rows are never removed, so row numbers don't shift under someone else's save). Values are written as plain text (`stringValue`). Never put a service-account key or API secret in `VITE_*` vars, because they end up in the browser bundle. Config: `VITE_GOOGLE_CLIENT_ID`, `VITE_SHEET_ID` (`.env`, gitignored; Netlify env vars). Without them the app falls back to `localStore` (browser only), where a "Load sample data" button fills in made-up data (`lib/demo.ts`). `data/` is gitignored and no longer used.
- All CSV values are strings. Table columns are defined in `lib/types.ts` (`TABLES`). Adding a column is backward compatible because missing columns parse as `''`.
- Times are WIB `+07:00` ISO strings, from `lib/shift.ts` (`wibIso`, `shiftAt`). Don't use `new Date().toISOString()` for stored values.
- The UI text is a mix of Bahasa Indonesia and English, like the team's own messages. 
- Gmail cross-checking (phase 2) will need a backend. It's not built yet.
- Tests: `npm test` (vitest, `src/lib/lib.test.ts`) and `npm run test:browser [name]` (`e2e/*.test.mjs`: the app in headless Edge, with a simulated Google Sheet; it ignores `.env`, so it can't reach the real Sheet; screenshots in `e2e/out`, gitignored). Fixtures must be sanitized samples. Old CSV data can be imported once via the hidden `#import` page.

## Conventions

- Treat ticket IDs (`INCM-...`, `CRQ...`) as the primary keys for linking items, emails and sheets.
- Dates: store them in ISO 8601 with the WIB (+07:00) timezone. Show them as `DD/MM HH:mm` in HO messages.
- Real data lives only in the Google Sheet. Never commit it (`data/` is gitignored). Test fixtures must be sanitized samples.
