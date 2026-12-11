import type { Clash } from '../lib/merge';
import Modal from './Modal';

export interface Conflict {
  clashes: Clash[];
  keepMine: () => void;
  useTheirs: () => void;
}

/** Someone else saved a different value for a field you changed too: choose which one stays. */
export default function ConflictDialog({ conflict, onClose }: { conflict: Conflict; onClose: () => void }) {
  const choose = (then: () => void) => {
    onClose();
    then();
  };
  return (
    <Modal label="Someone else changed this too" role="alertdialog" className="card modal conflict-modal" onClose={onClose}>
      {(close) => (
        <>
          <h2>Someone else changed this too</h2>
          <p className="muted">They saved while you were editing. Nothing of yours has been saved yet.</p>
          {conflict.clashes.map((c) => (
            <div key={c.field} className="clash">
              <h3>{c.label}</h3>
              <div className="clash-sides">
                <div>
                  <div className="pending-label">Theirs</div>
                  <div className="clash-text" tabIndex={0}>{c.theirs || <span className="muted">(empty)</span>}</div>
                </div>
                <div>
                  <div className="pending-label">Yours</div>
                  <div className="clash-text" tabIndex={0}>{c.mine || <span className="muted">(empty)</span>}</div>
                </div>
              </div>
            </div>
          ))}
          <div className="row end">
            <button type="button" className="ghost" autoFocus onClick={close}>
              Go back and edit
            </button>
            <button type="button" onClick={() => choose(conflict.useTheirs)}>
              Use theirs
            </button>
            <button type="button" className="primary" onClick={() => choose(conflict.keepMine)}>
              Keep mine
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
