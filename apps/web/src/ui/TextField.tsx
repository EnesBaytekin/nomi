import { useId, type InputHTMLAttributes } from "react";
import { cx } from "./cx";

export interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string | null;
}

export function TextField({ label, error, className, id, ...rest }: TextFieldProps) {
  const auto = useId();
  const fieldId = id ?? auto;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={fieldId} className="text-sm font-medium text-muted">
        {label}
      </label>
      <input
        id={fieldId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${fieldId}-err` : undefined}
        className={cx(
          "min-h-11 rounded-xl border border-border bg-surface px-3 text-base text-fg",
          error && "border-danger",
          className,
        )}
        {...rest}
      />
      {error && (
        <p id={`${fieldId}-err`} className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
