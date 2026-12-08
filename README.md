# t2-report

A web app for the T2 (L2 application / production support) shift handover. It replaces the hand-edited handover text with a structured board.

- **One card per issue**, keyed by the INCM / CRQ ticket. Each card has a status (whose turn it is), a section (Active / Standstill / Takedown), who it's waiting on, the PIC and a due date.
- **Notes are only ever added, never rewritten.** Each note records the author, shift (S1/S2/S3) and time in WIB automatically. Quick buttons fill in common notes: *Sudah FU email*, *App owner membalas*, *CRQ*, *Deploy dijadwalkan*…
- **Needs FU flag** on any open item with no activity for more than 48h. **Due** flag when a deploy, CCB or ETA date arrives.
- **Handover flow:**
  - Checks before handover: stale items, due items, unfinished recurring tasks, what changed this shift.
  - A decision per item: *Lanjut* / *Perlu action* / *Close*.
  - Generates the HO text in the current format, with a copy button.
  - The incoming shift acknowledges the handover.
- **Recurring tasks** (per shift / daily / weekly), each ticked with who did it and when.
- **Announcements** with an expiry date. They show on the board and in the HO text.
- **Import:** paste the existing HO text and it is split into items and notes. Dates like `8/12:` and `07 Des |` are read. Re-importing doesn't create duplicates.

## Storage: CSV files in `data/`, no backend

Data is stored as CSV files in `data/` (`items.csv`, `notes.csv`, `handovers.csv`, `tasks.csv`, `task_done.csv`, `announcements.csv`). `npm run dev` opens that folder automatically: the dev server reads and writes it, so there's no setup screen. To use another folder, set `T2_DATA_DIR=/path npm run dev`.

`data/` is committed on purpose so colleagues get the same data. It contains real incident data, so **this repo must be private**. Edits from different people only meet through git (commit / pull).

If the app is deployed as a static site without the dev server, it asks for a folder instead (Chrome/Edge) or uses browser-only storage.

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests (parser, shift logic, CSV, handover text)
npm run build      # static build in dist/
npm run seed -- ho.txt   # import a HO text file into data/
```

The build is a plain static site. Anyone can open `dist/` through any static host, or run `npm run preview`.
