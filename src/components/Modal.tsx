import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useApp } from '../context';

// Every popup goes through <Modal>: it keeps keyboard focus inside, gives focus back when it closes,
// closes on Esc / outside click, and asks before throwing away unsaved text.

interface Layer {
  panel: HTMLElement;
  close: () => void;
}

/** Open popups, the top one last. Only the top one reacts to the keyboard. */
const layers: Layer[] = [];
/** What had focus on the page before any popup opened (fallback when a popup is replaced by another). */
let opener: HTMLElement | null = null;

/** Is any popup open? (Opening another issue then could lose what's typed in it.) */
export const popupOpen = () => layers.length > 0;

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)';

/** An open dropdown: Esc should close only that. (Browsers without :open throw on it.) */
function dropdownOpen(): boolean {
  try {
    return !!document.querySelector('select:open');
  } catch {
    return false;
  }
}

// On document, not window: VS Code's built-in browser takes Esc in a window listener of its own.
// Don't check e.defaultPrevented here. To handle Esc inside a popup, call e.stopPropagation().
function onKeyDown(e: KeyboardEvent) {
  const top = layers.at(-1);
  if (!top) return;
  if (e.key === 'Escape') {
    if (dropdownOpen()) return e.stopPropagation(); // the browser closes it, as long as VS Code doesn't get the key
    e.preventDefault();
    top.close();
  } else if (e.key === 'Tab') {
    const inside = [...top.panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
    if (!inside.length) inside.push(top.panel);
    // The "Sign in again" bar sits above popups, so it's part of the loop too.
    const above = [...document.querySelectorAll<HTMLElement>('[data-above-popups] button:not(:disabled)')];
    const active = document.activeElement as HTMLElement;
    const first = inside[0];
    const last = inside.at(-1)!;
    const inPanel = top.panel.contains(active) && active !== top.panel;
    if (inPanel && active !== (e.shiftKey ? first : last)) return; // the browser moves it
    const loop = [...above, ...inside];
    const at = loop.indexOf(active);
    e.preventDefault();
    if (at < 0) (e.shiftKey ? last : first).focus();
    else loop[(at + (e.shiftKey ? -1 : 1) + loop.length) % loop.length].focus();
  }
}

/** The browser's own "Leave site?" question when the tab is closed or reloaded with unsaved text. */
export function useWarnOnUnload(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
}

interface Props {
  label: string;
  /** There is unsaved text: ask before closing. */
  dirty?: boolean;
  onClose: () => void;
  role?: 'dialog' | 'alertdialog';
  overlayClass?: string;
  className?: string;
  /** Gets `close`, which asks first when there is unsaved text (for the ✕ and Cancel buttons). */
  children: (close: () => void) => ReactNode;
}

export default function Modal({ label, dirty = false, onClose, role = 'dialog', overlayClass = '', className = 'card modal', children }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const [asking, setAsking] = useState(false);
  // Read during the first render, before an autoFocus field inside takes the focus.
  const [prev] = useState(() => document.activeElement as HTMLElement | null);

  const close = () => (dirty ? setAsking(true) : onClose());
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });
  useWarnOnUnload(dirty);

  const { saveError, clearSaveError } = useApp();
  const main = role === 'dialog';
  useEffect(() => {
    if (!main) return;
    clearSaveError();
    return clearSaveError;
  }, [main, clearSaveError]);

  useEffect(() => {
    const el = panel.current!;
    if (prev && prev !== document.body && !prev.closest('[aria-modal]')) opener = prev;
    const layer: Layer = { panel: el, close: () => closeRef.current() };
    if (!layers.length) document.addEventListener('keydown', onKeyDown);
    layers.push(layer);
    if (!el.contains(document.activeElement)) el.focus();

    return () => {
      layers.splice(layers.indexOf(layer), 1);
      if (!layers.length) document.removeEventListener('keydown', onKeyDown);
      // Later, so a popup that opens in place of this one can take the focus first.
      setTimeout(() => {
        if (el.isConnected) return;
        const target = prev?.isConnected && prev !== document.body ? prev : opener;
        const top = layers.at(-1);
        if (target?.isConnected && (!top || top.panel.contains(target))) target.focus();
      });
    };
  }, [prev]);

  return (
    <>
      <div
        className={`overlay ${overlayClass}`}
        onMouseDown={(e) => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault(); // keep the focus where it was
          close();
        }}
      >
        <div ref={panel} className={className} role={role} aria-modal="true" aria-label={label} tabIndex={-1}>
          {main && saveError && (
            <div className="banner error modal-error" role="alert">
              <strong>Not saved.</strong> {saveError.replace(/\.?$/, '.')} Anything you typed is still here, so you can try again.
            </div>
          )}
          {children(close)}
        </div>
      </div>
      {asking && <DiscardDialog onKeep={() => setAsking(false)} onDiscard={onClose} />}
    </>
  );
}

interface ConfirmProps {
  title: string;
  children: ReactNode;
  /** Text of the button that goes ahead. */
  action: string;
  /** Red for deleting, closing or discarding; otherwise the normal blue. */
  tone?: 'danger' | 'primary';
  cancel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/** "Are you sure?" Use this instead of the browser's confirm(). The safe button has the focus. */
export function ConfirmDialog({ title, children, action, tone = 'danger', cancel = 'Cancel', onConfirm, onCancel }: ConfirmProps) {
  return (
    <Modal label={title} role="alertdialog" className="card modal confirm-modal" onClose={onCancel}>
      {() => (
        <>
          <h2>{title}</h2>
          {children}
          <div className="row end">
            {tone === 'primary' && (
              <button type="button" className="ghost" autoFocus onClick={onCancel}>
                {cancel}
              </button>
            )}
            <button type="button" className={tone} onClick={onConfirm}>
              {action}
            </button>
            {tone === 'danger' && (
              <button type="button" className="primary" autoFocus onClick={onCancel}>
                {cancel}
              </button>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}

export function DiscardDialog({ onKeep, onDiscard }: { onKeep: () => void; onDiscard: () => void }) {
  return (
    <ConfirmDialog title="Discard changes?" action="Discard" cancel="Keep editing" onConfirm={onDiscard} onCancel={onKeep}>
      <p className="muted">What you typed hasn't been saved yet.</p>
    </ConfirmDialog>
  );
}
