// Every field is a string because every table round-trips through CSV.

export type Status = 'open' | 'closed';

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

export interface DB {
  items: Item[];
  notes: Note[];
}

export const TABLES: { [K in keyof DB]: { file: string; cols: readonly string[] } } = {
  items: {
    file: 'items.csv',
    cols: ['id', 'ticket_id', 'subject', 'raised_by', 'status', 'created_at', 'updated_at', 'last_activity_at', 'closed_at', 'closed_by'],
  },
  notes: {
    file: 'notes.csv',
    cols: ['id', 'item_id', 'created_at', 'date_precision', 'shift', 'author', 'kind', 'body', 'edited_at', 'edited_by'],
  },
};
