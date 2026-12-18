# t2-report

A simple issue tracker for the T2 (L2 application / production support) team, to replace the hand-edited shift handover text.

1. **New issue:** email subject, ticket no. (picked up automatically from the subject), raised by.
2. **Open an issue** to add an update to its timeline, edit the subject or ticket, set it **pending** (waiting on another team, with a reason and an optional "remind me at" date), or **close** it (and reopen it if needed).
3. **Export HO** copies the handover text in the old format, or downloads it as Excel.

**Team schedule** shows who is on which shift, week by week. It reads the `schedule` tab (columns `id`, `date`, `shift`, `name`), which you edit in the app: **Edit** lets you pick people per shift, **Import CSV** adds rows from a file (columns `date`, `shift`, `name`), and **Generate next week** applies the weekly rotation S1 → S3 → S2 → S1.

Every timeline entry records who wrote it, which shift (S1/S2/S3) and the time in WIB. Issues with no update for more than 48h are flagged, and pending issues are flagged again on their remind date.

## Data: a Google Sheet, with Google sign-in

Everyone signs in with their **company Google account**. The app reads and writes the "T2 Report" Google Sheet (tabs `issues`, `timeline`, `extra_notes`, `deploys` and `schedule`) **as that person**:

- Only people the sheet is shared with can see or change the data. Anyone else gets "no access".
- There is no backend and no stored secret. The OAuth Client ID and Sheet ID are public identifiers, set in `.env` locally and as Netlify environment variables.
- Timeline authors come from the Google account.
- Saving writes only the rows that changed, so people editing at the same time don't overwrite each other.

Setup: copy `.env.example` to `.env` and fill in both values. In Google Cloud, the OAuth client's *Authorized JavaScript origins* must include `http://localhost:5173` and the Netlify URL.

Without `.env`, the app runs in local demo mode (browser storage only).

One-time import of old CSV data: open `#import` in the app and pick `items.csv` and `notes.csv`.

## Quick input & Apps Script auto-input (optional)

1. **Paste WA / email & deep links:** In **New issue**, click **Paste WA / email** to parse a forwarded WhatsApp handover line or email header (`Subject`, `From` / `Raised by`, and ticket IDs such as `INCM-...`, `CRQ...`, `RADAR #...`, or Jira keys). You can also open `#new-issue?subject=...&ticket=...&raised_by=...` to prefill the modal.
2. **Apps Script Web App ([`docs/apps-script-auto-input.gs`](docs/apps-script-auto-input.gs)):**
   - Open your Google Sheet → **Extensions → Apps Script**, paste `docs/apps-script-auto-input.gs` into `Code.gs`, and set `T2_WEBHOOK_SECRET` in **Project Settings → Script Properties**.
   - **Deploy → New deployment → Web app** (*Execute as: Me*, *Who has access: Anyone*).
   - **Optional web mode:** Setting `VITE_APPS_SCRIPT_URL` in `.env` switches the web app to sync through the Apps Script Web App without Google Sign-In. Leave `VITE_APPS_SCRIPT_URL` empty to keep standard Google OAuth (`sheetsStore`).
3. **Auto-push script ([`scripts/t2_auto_push.py`](scripts/t2_auto_push.py)):**
   - Filters brand-new L2 raise emails (`is_new_raise`, skipping `Re:`/`Fwd:` replies and existing threads) and posts them idempotently to the Apps Script webhook.
   - Required environment variables (via shell env or `.env` / `T2_ENV_FILE`):
     - `T2_APPS_SCRIPT_URL` — deployed Apps Script Web App URL
     - `T2_APPS_SCRIPT_SECRET` — must match `T2_WEBHOOK_SECRET` in Apps Script
     - `T2_STATE_FILE` *(optional)* — path to store pushed email UIDs (default: `~/.cache/t2-report/pushed_uids.json`)
   - Usage from Python:
     ```python
     import t2_auto_push
     result = t2_auto_push.push_new_raises(data)  # data = {"new_l2_emails": [...]}
     ```

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests
npm run build      # static build in dist/ (needs VITE_* env vars)
```

The build is a plain static site. Anyone can open `dist/` through any static host, or run `npm run preview`.
