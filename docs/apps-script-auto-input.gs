/**
 * Google Apps Script Web App for "Copy of T2 Report":
 * 1. Auto-input new L2 raise emails (POST without action, authenticated by secret).
 * 2. Read/sync all T2 Report tables for the web app (GET, and POST with action: 'sync').
 *
 * Setup:
 * 1. Open "Copy of T2 Report" -> Extensions -> Apps Script.
 * 2. Paste this file into Code.gs and set SECRET below (or in Script Properties: T2_WEBHOOK_SECRET).
 * 3. Deploy -> New deployment (or Manage deployments -> Edit -> New version) -> Web app -> Execute as: Me -> Who has access: Anyone.
 * 4. Copy the Web App URL into T2_APPS_SCRIPT_URL (backend) and VITE_APPS_SCRIPT_URL (web).
 */

const DEFAULT_SECRET = 'CHANGE_ME_SECRET';
const DELETED = '#deleted';

const TABLE_SPECS = {
  items: {
    tab: 'issues',
    cols: ['id', 'ticket_id', 'subject', 'raised_by', 'status', 'created_at', 'updated_at', 'last_activity_at', 'closed_at', 'closed_by', 'pending_reason', 'remind_at', 'follow_up', 'acked_at', 'acked_by', 'remind_time'],
  },
  notes: {
    tab: 'timeline',
    cols: ['id', 'item_id', 'created_at', 'date_precision', 'shift', 'author', 'kind', 'body', 'edited_at', 'edited_by'],
  },
  extras: {
    tab: 'extra_notes',
    cols: ['id', 'body', 'updated_at', 'updated_by'],
  },
  deploys: {
    tab: 'deploys',
    cols: ['id', 'ref', 'email', 'notes', 'exec_date', 'outcome', 'outcome_note', 'outcome_at', 'outcome_by', 'created_at', 'created_by', 'updated_at'],
  },
  schedule: {
    tab: 'schedule',
    cols: ['id', 'date', 'shift', 'name', 'updated_by', 'updated_at', 'status'],
  },
};

function getSecret_() {
  return PropertiesService.getScriptProperties().getProperty('T2_WEBHOOK_SECRET') || DEFAULT_SECRET;
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function wibIso_(d) {
  return Utilities.formatDate(d || new Date(), 'GMT+7', "yyyy-MM-dd'T'HH:mm:ss'+07:00'");
}

function shiftAt_(d) {
  const h = Number(Utilities.formatDate(d || new Date(), 'GMT+7', 'H'));
  if (h >= 7 && h < 15) return 'S1';
  if (h >= 15 && h < 23) return 'S2';
  return 'S3';
}

function ensureSheet_(ss, spec) {
  let sh = ss.getSheetByName(spec.tab);
  if (!sh) {
    sh = ss.insertSheet(spec.tab);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, spec.cols.length).setValues([spec.cols]);
  } else if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, spec.cols.length).setValues([spec.cols]);
  }
  return sh;
}

function readTable_(ss, key) {
  const spec = TABLE_SPECS[key];
  const sh = ensureSheet_(ss, spec);
  const lastRow = sh.getLastRow();
  const lastCol = sh.getLastColumn();
  if (lastRow <= 1 || lastCol === 0) return [];
  const values = sh.getRange(1, 1, lastRow, lastCol).getValues();
  const headers = values[0].map(String);
  const idIdx = headers.indexOf('id');
  const rows = [];
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    const id = idIdx >= 0 ? String(r[idIdx] || '') : '';
    if (!id || id === DELETED) continue;
    const obj = {};
    for (let c = 0; c < spec.cols.length; c++) {
      const colName = spec.cols[c];
      const at = headers.indexOf(colName);
      obj[colName] = at >= 0 && r[at] != null ? String(r[at]) : '';
    }
    rows.push(obj);
  }
  return rows;
}

function readAll_(ss) {
  const db = {};
  const keys = Object.keys(TABLE_SPECS);
  for (let i = 0; i < keys.length; i++) {
    db[keys[i]] = readTable_(ss, keys[i]);
  }
  return db;
}

function applyDiff_(ss, key, diff) {
  if (!diff) return;
  const spec = TABLE_SPECS[key];
  const sh = ensureSheet_(ss, spec);
  const lastCol = Math.max(sh.getLastColumn(), spec.cols.length);
  const headers = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
  const idIdx = headers.indexOf('id');
  if (idIdx < 0) return;

  const rowMap = {};
  const lastRow = sh.getLastRow();
  if (lastRow > 1) {
    const idVals = sh.getRange(2, idIdx + 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < idVals.length; i++) {
      const rid = String(idVals[i][0] || '');
      if (rid && rid !== DELETED) rowMap[rid] = i + 2;
    }
  }

  const updates = diff.updates || [];
  for (let i = 0; i < updates.length; i++) {
    const rec = updates[i];
    const rowNum = rowMap[rec.id];
    if (rowNum) {
      const rowVals = headers.map((h) => (rec[h] !== undefined && rec[h] !== null ? String(rec[h]) : ''));
      sh.getRange(rowNum, 1, 1, headers.length).setValues([rowVals]);
    }
  }

  const deletes = diff.deletes || [];
  for (let i = 0; i < deletes.length; i++) {
    const rowNum = rowMap[deletes[i]];
    if (rowNum) {
      sh.getRange(rowNum, idIdx + 1).setValue(DELETED);
    }
  }

  const appends = diff.appends || [];
  if (appends.length > 0) {
    const newRows = appends.map((rec) =>
      headers.map((h) => (rec[h] !== undefined && rec[h] !== null ? String(rec[h]) : ''))
    );
    sh.getRange(sh.getLastRow() + 1, 1, newRows.length, headers.length).setValues(newRows);
  }
}

function doGet() {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    return jsonOut_({ ok: true, db: readAll_(ss) });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const ss = SpreadsheetApp.getActiveSpreadsheet();

    if (body.action === 'sync') {
      const diffs = body.diffs || {};
      const keys = Object.keys(TABLE_SPECS);
      for (let i = 0; i < keys.length; i++) {
        applyDiff_(ss, keys[i], diffs[keys[i]]);
      }
      return jsonOut_({ ok: true, db: readAll_(ss) });
    }

    if (!body.secret || body.secret !== getSecret_()) {
      return jsonOut_({ ok: false, error: 'unauthorized' });
    }

    const subject = String(body.subject || '').trim();
    const ticketId = String(body.ticket_id || '').trim();
    const raisedBy = String(body.raised_by || '').trim();
    const summary = String(body.summary || '').trim();
    if (!subject || !raisedBy) {
      return jsonOut_({ ok: false, error: 'subject and raised_by are required' });
    }

    const issuesSheet = ensureSheet_(ss, TABLE_SPECS.items);
    const timelineSheet = ensureSheet_(ss, TABLE_SPECS.notes);

    const issueHeaders = issuesSheet.getRange(1, 1, 1, issuesSheet.getLastColumn()).getValues()[0].map(String);
    const idCol = issueHeaders.indexOf('id');
    const ticketCol = issueHeaders.indexOf('ticket_id');
    const statusCol = issueHeaders.indexOf('status');

    // Duplicate check: skip if an open or pending issue already has this ticket_id.
    if (ticketId && ticketCol >= 0 && issuesSheet.getLastRow() > 1) {
      const target = ticketId.toUpperCase();
      const rows = issuesSheet.getRange(2, 1, issuesSheet.getLastRow() - 1, issueHeaders.length).getValues();
      for (let i = 0; i < rows.length; i++) {
        const rid = String(rows[i][idCol] || '');
        const st = String(rows[i][statusCol] || '');
        const tk = String(rows[i][ticketCol] || '').trim().toUpperCase();
        if (rid && rid !== DELETED && st !== 'closed' && tk === target) {
          return jsonOut_({ ok: true, skipped: 'duplicate', id: rid });
        }
      }
    }

    const nowDate = new Date();
    const nowIso = String(body.created_at || '').trim() || wibIso_(nowDate);
    const itemId = 'auto-' + Utilities.getUuid().slice(0, 12);

    const issueRecord = {
      id: itemId,
      ticket_id: ticketId,
      subject: subject,
      raised_by: raisedBy,
      status: 'open',
      created_at: nowIso,
      updated_at: nowIso,
      last_activity_at: nowIso,
      closed_at: '',
      closed_by: '',
      pending_reason: '',
      remind_at: '',
      follow_up: '',
      acked_at: '',
      acked_by: '',
      remind_time: '',
    };
    issuesSheet.appendRow(issueHeaders.map((h) => (issueRecord[h] !== undefined ? issueRecord[h] : '')));

    const tlHeaders = timelineSheet.getRange(1, 1, 1, timelineSheet.getLastColumn()).getValues()[0].map(String);
    const tlRecord = {
      id: 'auto-' + Utilities.getUuid().slice(0, 12),
      item_id: itemId,
      created_at: nowIso,
      date_precision: 'exact',
      shift: shiftAt_(nowDate),
      author: raisedBy,
      kind: 'system',
      body: 'Issue created (auto from L2 email)',
      edited_at: '',
      edited_by: '',
    };
    timelineSheet.appendRow(tlHeaders.map((h) => (tlRecord[h] !== undefined ? tlRecord[h] : '')));

    if (summary) {
      const noteRecord = {
        id: 'auto-' + Utilities.getUuid().slice(0, 12),
        item_id: itemId,
        created_at: nowIso,
        date_precision: 'exact',
        shift: shiftAt_(nowDate),
        author: raisedBy,
        kind: 'note',
        body: summary,
        edited_at: '',
        edited_by: '',
      };
      timelineSheet.appendRow(tlHeaders.map((h) => (noteRecord[h] !== undefined ? noteRecord[h] : '')));
    }

    return jsonOut_({ ok: true, id: itemId, ticket_id: ticketId, subject: subject });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}
