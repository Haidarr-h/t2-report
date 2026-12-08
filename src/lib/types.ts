// Every field is a string because every table round-trips through CSV.

export type Status =
  | 'need_action'
  | 'waiting_app_owner'
  | 'waiting_other_team'
  | 'waiting_deploy'
  | 'monitoring'
  | 'closed';

export const STATUSES: Status[] = [
  'need_action',
  'waiting_app_owner',
  'waiting_other_team',
  'waiting_deploy',
  'monitoring',
  'closed',
];

export const STATUS_LABEL: Record<Status, string> = {
  need_action: 'Need Action (us)',
  waiting_app_owner: 'Waiting App Owner',
  waiting_other_team: 'Waiting Other Team',
  waiting_deploy: 'Waiting Deploy / CRQ',
  monitoring: 'Monitoring',
  closed: 'Closed',
};

export type Bucket = 'active' | 'standstill' | 'takedown';
export const BUCKETS: Bucket[] = ['active', 'standstill', 'takedown'];
export const BUCKET_LABEL: Record<Bucket, string> = {
  active: 'Active',
  standstill: 'Standstill',
  takedown: 'Takedown',
};

export const TAGS = [
  'Alert',
  'Action Required',
  'Finding',
  'Error',
  'RCA',
  'Confirmation',
  'Investigation',
  'Recommendation',
];

export interface Item {
  id: string;
  ticket_id: string;
  title: string;
  tag: string;
  service: string;
  status: Status;
  bucket: Bucket;
  waiting_on: string;
  pic: string;
  email_subject: string;
  due_date: string; // YYYY-MM-DD
  due_label: string;
  created_by: string;
  created_at: string;
  updated_at: string;
  last_activity_at: string;
  closed_at: string;
}

export type NoteKind = 'note' | 'fu' | 'reply' | 'crq' | 'deploy' | 'answered' | 'system' | 'import';

export interface Note {
  id: string;
  item_id: string;
  created_at: string;
  date_precision: 'exact' | 'day' | 'unknown';
  shift: string;
  author: string;
  kind: NoteKind;
  body: string;
}

export type Decision = 'carry' | 'action' | 'close';

export interface Handover {
  id: string;
  created_at: string;
  shift_no: string;
  shift_date: string;
  author: string;
  decisions: string; // JSON Record<itemId, Decision>
  general_note: string;
  text: string;
  acked_by: string;
  acked_at: string;
}

export type Cadence = 'shift' | 'daily' | 'weekly';
export const CADENCE_LABEL: Record<Cadence, string> = {
  shift: 'Every shift',
  daily: 'Daily',
  weekly: 'Weekly',
};

export interface Task {
  id: string;
  name: string;
  cadence: Cadence;
  link: string;
  active: string; // '1' | '0'
}

export interface TaskDone {
  id: string; // `${task_id}|${period}`
  task_id: string;
  period: string;
  done_by: string;
  done_at: string;
}

export interface Announcement {
  id: string;
  body: string;
  author: string;
  created_at: string;
  expires_at: string; // YYYY-MM-DD, inclusive; '' = no expiry
  active: string; // '1' | '0'
}

export interface DB {
  items: Item[];
  notes: Note[];
  handovers: Handover[];
  tasks: Task[];
  taskDone: TaskDone[];
  announcements: Announcement[];
}

export const TABLES: { [K in keyof DB]: { file: string; cols: readonly string[] } } = {
  items: {
    file: 'items.csv',
    cols: [
      'id', 'ticket_id', 'title', 'tag', 'service', 'status', 'bucket', 'waiting_on', 'pic',
      'email_subject', 'due_date', 'due_label', 'created_by', 'created_at', 'updated_at',
      'last_activity_at', 'closed_at',
    ],
  },
  notes: {
    file: 'notes.csv',
    cols: ['id', 'item_id', 'created_at', 'date_precision', 'shift', 'author', 'kind', 'body'],
  },
  handovers: {
    file: 'handovers.csv',
    cols: [
      'id', 'created_at', 'shift_no', 'shift_date', 'author', 'decisions', 'general_note',
      'text', 'acked_by', 'acked_at',
    ],
  },
  tasks: { file: 'tasks.csv', cols: ['id', 'name', 'cadence', 'link', 'active'] },
  taskDone: { file: 'task_done.csv', cols: ['id', 'task_id', 'period', 'done_by', 'done_at'] },
  announcements: {
    file: 'announcements.csv',
    cols: ['id', 'body', 'author', 'created_at', 'expires_at', 'active'],
  },
};
