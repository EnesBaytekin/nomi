import { NOTE_MAX_LENGTH } from "@nomi/shared";
import { useState } from "react";
import { Button, Dialog } from "../../ui";

/** Optional note, kept out of the main flow until asked for. */
export function NoteDialog({
  open,
  onClose,
  value,
  onApply,
}: {
  open: boolean;
  onClose: () => void;
  value: string;
  onApply: (note: string) => void;
}) {
  return (
    <Dialog open={open} onClose={onClose} title="Not ekle">
      {open && <NoteForm value={value} onApply={onApply} onCancel={onClose} />}
    </Dialog>
  );
}

function NoteForm({ value, onApply, onCancel }: { value: string; onApply: (n: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(value);
  return (
    <div className="flex flex-col gap-3">
      <label htmlFor="expense-note" className="text-sm font-medium text-muted">
        Not (isteğe bağlı)
      </label>
      <textarea
        id="expense-note"
        autoFocus
        rows={3}
        maxLength={NOTE_MAX_LENGTH}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className="rounded-xl border border-border bg-surface px-3 py-2 text-base text-fg"
      />
      <p className="text-right text-xs text-muted">
        {text.length}/{NOTE_MAX_LENGTH}
      </p>
      <Button variant="primary" onClick={() => onApply(text.trim())}>
        Tamam
      </Button>
      <div className="flex gap-2 [&>*]:flex-1">
        <Button onClick={() => onApply("")}>Notu sil</Button>
        <Button onClick={onCancel}>Vazgeç</Button>
      </div>
    </div>
  );
}
