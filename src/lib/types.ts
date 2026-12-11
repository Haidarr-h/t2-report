// Every field is a string because every table round-trips through CSV.

/** open → pending (waiting on someone outside T2) → open again, or closed (ticket done). */
export type Status = 'open' | 'pending' | 'closed';

export interface Item {
  id: string;
  ticket_id: string;
  subject: string; // email subject
  raised_by: string;
  status: Status;
  created_at: string;
  updated_at: string;
  last_activity_at: string;
  closed_at: string;
  closed_by: string;
  /** Why it's pending, e.g. "Waiting app owner reply". '' unless status is pending. */
  pending_reason: string;
  /** YYYY-MM-DD (WIB): follow up again on this date. Optional, only while pending. */
  remind_at: string;
  /** HH:mm (WIB), optional, only with remind_at. '' = from 00:00. */
  remind_time: string;
  /** 'none' = pending but never flagged for follow-up (takedown); '' = normal rules. */
  follow_up: string;
  /** Last mailbox check (the Ack button), WIB ISO. Needed once per ack window; see needsAck. */
  acked_at: string;
  acked_by: string;
}

export type NoteKind = 'note' | 'system' | 'import';

export interface Note {
  id: string;
  item_id: string;
  created_at: string;
  date_precision: 'exact' | 'day' | 'unknown';
  shift: string;
  author: string;
  kind: NoteKind;
  body: string;
  edited_at: string; // '' when never edited
  edited_by: string;
}

/** Free-text page "Notes": one shared row (id = EXTRA_ID) that is appended to the HO text. */
export interface Extra {
  id: string;
  body: string;
  updated_at: string;
  updated_by: string;
}

export const EXTRA_ID = 'ho-extra';

/**
 * How a deployment went. '' = no result yet. (Rescheduling isn't a result: it moves the date and the item stays open.)
 * 'deleted' = removed from the list by someone; it stays in the Closed tab so there is a record.
 */
export type DeployOutcome = '' | 'success' | 'success_note' | 'failed' | 'canceled' | 'deleted';

/** A support deployment: info arrives in shift 1, is handed to shift 2, and shift 3 executes it. */
export interface Deploy {
  id: string;
  ref: string; // CRQ / SR number
  email: string; // related email (subject)
  notes: string; // additional notes
  exec_date: string; // YYYY-MM-DD (WIB)
  outcome: string; // DeployOutcome
  outcome_note: string;
  outcome_at: string;
  outcome_by: string;
  created_at: string;
  created_by: string;
  updated_at: string;
}

/** One person on one shift on one day. Edited on the Team schedule page (tab `schedule`). */
export interface ShiftRow {
  id: string; // `${date}|${shift}|${name}`
  date: string; // YYYY-MM-DD (the date the shift starts on)
  shift: string; // S1 | S2 | S3 | OFFICE
  name: string; // person's name, or "OFF" when nobody works that shift that day
  status: string; // '' = works that shift, 'leave' = in the team for that day but on vacation / leave (red in the Excel planner)
  updated_by: string; // '' for rows imported from the planner
  updated_at: string;
}

export interface DB {
  items: Item[];
  notes: Note[];
  extras: Extra[];
  deploys: Deploy[];
  schedule: ShiftRow[];
}

/** `file` = CSV file name (local mode / import), `tab` = Google Sheet tab name. */
export const TABLES: { [K in keyof DB]: { file: string; tab: string; cols: readonly string[] } } = {
  items: {
    file: 'items.csv',
    tab: 'issues',
    cols: ['id', 'ticket_id', 'subject', 'raised_by', 'status', 'created_at', 'updated_at', 'last_activity_at', 'closed_at', 'closed_by', 'pending_reason', 'remind_at', 'follow_up', 'acked_at', 'acked_by', 'remind_time'],
  },
  notes: {
    file: 'notes.csv',
    tab: 'timeline',
    cols: ['id', 'item_id', 'created_at', 'date_precision', 'shift', 'author', 'kind', 'body', 'edited_at', 'edited_by'],
  },
  extras: {
    file: 'extras.csv',
    tab: 'extra_notes',
    cols: ['id', 'body', 'updated_at', 'updated_by'],
  },
  deploys: {
    file: 'deploys.csv',
    tab: 'deploys',
    cols: ['id', 'ref', 'email', 'notes', 'exec_date', 'outcome', 'outcome_note', 'outcome_at', 'outcome_by', 'created_at', 'created_by', 'updated_at'],
  },
  schedule: {
    file: 'schedule.csv',
    tab: 'schedule',
    cols: ['id', 'date', 'shift', 'name', 'updated_by', 'updated_at', 'status'],
  },
};
