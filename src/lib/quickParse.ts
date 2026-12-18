// Helpers to prefill the "New issue" form from a #new-issue?... deep link or pasted WA/email text.

export interface IssuePrefill {
  subject: string;
  ticket: string;
  raisedBy: string;
}

const TICKET_PATTERNS = [
  /\bINCM-\d{8}-\d{8}\b/i,
  /\bCRQ\d{6,}\b/i,
  /\bRADAR\s*#\d+\b/i,
  /\b[A-Z]{2,8}-\d{1,6}\b/,
];

/** Extract the first known ticket identifier (INCM, CRQ, RADAR, Jira key) from text, or ''. */
export function extractTicket(text: string): string {
  for (const re of TICKET_PATTERNS) {
    const m = text.match(re)?.[0];
    if (m) return m.replace(/\s+/g, ' ').toUpperCase();
  }
  return '';
}

/** Parse `#new-issue?subject=...&ticket=...&raised_by=...`. Returns null if the hash is not `#new-issue`. */
export function parseNewIssueHash(hash: string): IssuePrefill | null {
  const clean = hash.replace(/^#/, '');
  const qIdx = clean.indexOf('?');
  const path = (qIdx >= 0 ? clean.slice(0, qIdx) : clean).replace(/\/+$/, '').toLowerCase();
  if (path !== 'new-issue') return null;
  const params = new URLSearchParams(qIdx >= 0 ? clean.slice(qIdx + 1) : '');
  const subject = (params.get('subject') ?? '').trim();
  const ticket = (params.get('ticket') ?? '').trim() || extractTicket(subject);
  const raisedBy = (params.get('raised_by') ?? params.get('raisedBy') ?? '').trim();
  return { subject, ticket, raisedBy };
}

function cleanSender(raw: string): string {
  return raw
    .split('<')[0]
    .replace(/[*_`"]/g, '')
    .trim();
}

/**
 * Parse a pasted WhatsApp HO-EMAIL item or email header block into `{ subject, ticket, raisedBy }`.
 * Falls back to the first non-empty line as `subject` if no explicit `Subject:` label is found.
 */
export function parseEmailSnippet(text: string): IssuePrefill {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let subject = '';
  let raisedBy = '';

  for (const line of lines) {
    if (!raisedBy) {
      const waSender = line.match(/^\*?\d+\.\s*([^*\n|]+?)\*?\s*\|/);
      if (waSender) raisedBy = cleanSender(waSender[1]);
      else {
        const hdrSender = line.match(/^(?:From|Oleh|Raised\s*by)\s*:\s*(.+)$/i);
        if (hdrSender) raisedBy = cleanSender(hdrSender[1]);
      }
    }
    if (!subject) {
      const subMatch = line.match(/^\*?(?:Subject|Subjek)\s*:\*?\s*(.+)$/i);
      if (subMatch) {
        subject = subMatch[1]
          .replace(/\s*\[protected\]\s*$/i, '')
          .replace(/^(?:(?:Re|Fwd|Fw)\s*:\s*)+/i, '')
          .trim();
      }
    }
  }

  if (!subject && lines.length) {
    subject = lines[0].replace(/^(?:(?:Re|Fwd|Fw)\s*:\s*)+/i, '').trim();
  }

  const ticket = extractTicket(subject) || extractTicket(text);
  return { subject, ticket, raisedBy };
}
