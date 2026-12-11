// Two people editing the same thing: keep both edits when they touch different fields, ask when they don't.

/** The save was stopped before anything was written. */
export class SaveStopped extends Error {}

export interface Clash {
  field: string;
  label: string;
  mine: string;
  theirs: string;
}

/** Someone else changed the same fields since this form was opened. */
export class ConflictError extends SaveStopped {
  constructor(public clashes: Clash[]) {
    super('Someone else changed this while you were editing.');
  }
  /** field -> the other person's value */
  get theirs(): Record<string, string> {
    return Object.fromEntries(this.clashes.map((c) => [c.field, c.theirs]));
  }
}

/**
 * `base` = the values when the form was opened, `latest` = what is stored now.
 * Fields I didn't change keep the latest value. Fields we both changed, to something different, are a conflict.
 */
export function mergeFields<T extends { [K in keyof T]: string }>(base: T, mine: T, latest: T, labels: Record<keyof T, string>): T {
  const out = { ...latest };
  const clashes: Clash[] = [];
  for (const f of Object.keys(labels) as (keyof T)[]) {
    if (mine[f] === base[f]) continue;
    if (latest[f] !== base[f] && latest[f] !== mine[f]) clashes.push({ field: String(f), label: labels[f], mine: mine[f], theirs: latest[f] });
    out[f] = mine[f];
  }
  if (clashes.length) throw new ConflictError(clashes);
  return out;
}
