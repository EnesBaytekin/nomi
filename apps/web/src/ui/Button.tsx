import type { ButtonHTMLAttributes } from "react";
import { cx } from "./cx";

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";

const variants: Record<ButtonVariant, string> = {
  primary: "bg-accent text-accent-fg font-semibold",
  secondary: "bg-surface-2 text-fg border border-border",
  danger: "bg-danger text-bg font-semibold",
  ghost: "text-accent",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  block?: boolean;
}

/** 44px minimum height touch target. */
export function Button({ variant = "secondary", block, className, type = "button", ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(
        "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-base transition-opacity active:opacity-80 disabled:opacity-40",
        variants[variant],
        block && "w-full",
        className,
      )}
      {...rest}
    />
  );
}
