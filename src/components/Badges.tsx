import { STATUS_LABEL, type Item, type Status } from '../lib/types';
import { isDue, isStale } from '../lib/selectors';
import { fmtShortDate } from '../lib/shift';

export function StatusPill({ status }: { status: Status }) {
  return <span className={`pill st-${status}`}>{STATUS_LABEL[status]}</span>;
}

export function ItemBadges({ item, now }: { item: Item; now: number }) {
  return (
    <>
      {isStale(item, now) && <span className="badge stale" title="Tidak ada aktivitas >48 jam">Needs FU</span>}
      {isDue(item, now) && (
        <span className="badge due" title={item.due_label}>
          Due {fmtShortDate(item.due_date)}
        </span>
      )}
      {!isDue(item, now) && item.due_date && item.status !== 'closed' && (
        <span className="badge soft" title={item.due_label}>
          📅 {fmtShortDate(item.due_date)}
        </span>
      )}
    </>
  );
}
