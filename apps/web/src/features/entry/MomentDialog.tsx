import { localDateForInstant } from "@nomi/shared";
import { useState } from "react";
import { useNow } from "../../lib/hooks";
import { FUTURE_TOLERANCE_MS, localTimeForInstant, zonedInstant } from "../../lib/localTime";
import { Button, Dialog, Notice, TextField } from "../../ui";

/** Choose when the expense happened (default: now). Input is read in the user's timezone, not the device's. */
export function MomentDialog({
  open,
  onClose,
  timeZone,
  value,
  onApply,
}: {
  open: boolean;
  onClose: () => void;
  timeZone: string;
  /** Currently chosen instant, or null for "now". */
  value: number | null;
  onApply: (utcMs: number | null) => void;
}) {
  return (
    <Dialog open={open} onClose={onClose} title="Ne zaman harcadınız?">
      {open && <MomentForm timeZone={timeZone} value={value} onApply={onApply} onCancel={onClose} />}
    </Dialog>
  );
}

function MomentForm({
  timeZone,
  value,
  onApply,
  onCancel,
}: {
  timeZone: string;
  value: number | null;
  onApply: (utcMs: number | null) => void;
  onCancel: () => void;
}) {
  const now = useNow(10_000);
  const [opened] = useState(() => Date.now());
  const start = value ?? opened;
  const [date, setDate] = useState(() => localDateForInstant(start, timeZone));
  const [time, setTime] = useState(() => localTimeForInstant(start, timeZone));
  const [touched, setTouched] = useState(false);
  const today = localDateForInstant(opened, timeZone);

  const instant = zonedInstant(date, time, timeZone);
  const future = instant !== null && instant > now + FUTURE_TOLERANCE_MS;
  const problem = instant === null ? "Geçerli bir tarih ve saat girin." : future ? "Gelecekteki bir zaman seçilemez." : null;

  function apply() {
    if (problem || instant === null || instant > Date.now() + FUTURE_TOLERANCE_MS) return;
    // Untouched while "now" was selected: stay on "now" instead of freezing the time the dialog opened.
    onApply(value === null && !touched ? null : instant);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <TextField
          label="Tarih"
          type="date"
          value={date}
          max={today}
          onChange={(e) => {
            setDate(e.target.value);
            setTouched(true);
          }}
        />
        <TextField
          label="Saat"
          type="time"
          value={time}
          onChange={(e) => {
            setTime(e.target.value);
            setTouched(true);
          }}
        />
      </div>
      <p className="text-sm text-muted">Saat dilimi: {timeZone}. Kaydedilince tekrar “Şimdi”ye döner.</p>
      {problem && <Notice tone="error">{problem}</Notice>}
      <Button variant="primary" disabled={problem !== null} onClick={apply}>
        Tamam
      </Button>
      <div className="flex gap-2 [&>*]:flex-1">
        <Button onClick={() => onApply(null)}>Şimdi</Button>
        <Button onClick={onCancel}>Vazgeç</Button>
      </div>
    </div>
  );
}
