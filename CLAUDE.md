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

## Current scope (decided 2026-12-08)

The user wants the app **as simple as possible**. The layout has a sidebar with exactly two menus (styled like the team's other internal tool):
- **Dashboard:** stat cards (open, needs follow-up, updated today, closed this month), latest updates, needs-follow-up list.
- **Work items:** a table of issues, with tabs Open / Needs follow-up / Raised by me / Closed / All.

The issue flow:
- **New issue:** email subject, ticket no., raised by.
- **Issue view:** add a timeline update (with author), edit subject or ticket, close or reopen.

The handover generator, import, recurring tasks, announcements and statuses were built and then removed on purpose (see git history). Don't add them back unless asked.

## Tech

- React (Vite + TypeScript), standard layout at the repo root (`src/`). There is no backend, by the user's choice: keep it simple first.
- Storage is CSV files in the repo's `data/` folder. `npm run dev` (and `npm run preview`) serve a small file API from `vite.config.ts` (`/api/files/<table>.csv`), and the app connects to it automatically. A static build (Netlify) bundles `data/*.csv` and loads it automatically, keeping edits in the visitor's browser (`staticBackend`). With no data at all, it falls back to browser storage. There is no setup screen. The author name is typed in the form and remembered in localStorage. `src/lib/storage.ts` is the only place that does file I/O. Every mutation is re-read → apply → write the changed tables (`mutateDB`). That's how teammates sharing a synced folder avoid overwriting each other. Keep all mutations as pure functions in `lib/ops.ts`.
- All CSV values are strings. Table columns are defined in `lib/types.ts` (`TABLES`). Adding a column is backward compatible because missing columns parse as `''`.
- Times are WIB `+07:00` ISO strings, from `lib/shift.ts` (`wibIso`, `shiftAt`). Don't use `new Date().toISOString()` for stored values.
- The UI text is a mix of Bahasa Indonesia and English, like the team's own messages. 
- Gmail cross-checking (phase 2) will need a backend. It's not built yet.
- Tests: `npm test` (vitest, `src/lib/lib.test.ts`). Fixtures must be sanitized samples. Real HO text and generated data go in `data/`, which is committed on purpose so colleagues can share it. The repo must therefore be private.

## Conventions

- Treat ticket IDs (`INCM-...`, `CRQ...`) as the primary keys for linking items, emails and sheets.
- Dates: store them in ISO 8601 with the WIB (+07:00) timezone. Show them as `DD/MM HH:mm` in HO messages.
- Real data belongs only in `data/`. Keep it out of source code and test fixtures, which must use sanitized samples. Never push while the GitHub repo is public.
