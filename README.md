# t2-report

A simple issue tracker for the T2 (L2 application / production support) team, to replace the hand-edited shift handover text.

1. **New issue:** email subject, ticket no. (picked up automatically from the subject), raised by.
2. **Open an issue** to add an update to its timeline, edit the subject or ticket, or **close** it (and reopen it if needed).

Every timeline entry records who wrote it, which shift (S1/S2/S3) and the time in WIB. Open issues with no update for more than 48h are flagged.

## Storage: CSV files in `data/`, no backend

Data is stored as CSV files in `data/` (`items.csv`, `notes.csv`). `npm run dev` opens that folder automatically: the dev server reads and writes it, so there's no setup screen. To use another folder, set `T2_DATA_DIR=/path npm run dev`.

`data/` is committed on purpose so colleagues get the same data. It contains real incident data, so **this repo must be private**. Edits from different people only meet through git (commit / pull).

There is no setup screen: the app opens onto the data straight away. The name typed in "Raised by" / "Oleh" is remembered in the browser.

On a static deploy (Netlify, using `netlify.toml`), `data/*.csv` is bundled into the site and loads automatically. Edits there are saved only in that visitor's browser. To change the data for everyone, edit it with `npm run dev`, then commit and push, which redeploys. Files a browser hasn't edited pick up the new deploy's data.

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests
npm run build      # static build in dist/
```

The build is a plain static site. Anyone can open `dist/` through any static host, or run `npm run preview`.
