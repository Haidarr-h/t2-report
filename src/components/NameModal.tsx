import { useState } from 'react';

interface Props {
  initial: string;
  onSave: (name: string) => void;
  onCancel?: () => void;
}

export default function NameModal({ initial, onSave, onCancel }: Props) {
  const [name, setName] = useState(initial);
  return (
    <div className="overlay">
      <form
        className="card modal narrow"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onSave(name.trim());
        }}
      >
        <h2>Nama kamu</h2>
        <p className="muted">Dipakai sebagai author di setiap catatan dan handover.</p>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="mis. Haidar" />
        <div className="row end">
          {onCancel && (
            <button type="button" className="ghost" onClick={onCancel}>
              Batal
            </button>
          )}
          <button className="primary" disabled={!name.trim()}>
            Simpan
          </button>
        </div>
      </form>
    </div>
  );
}
