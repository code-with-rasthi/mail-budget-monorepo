"use client";
import { useEffect, useEffectEvent, useRef, type ReactNode, type ComponentPropsWithRef } from "react";
import { Icon } from "./icon";
import s from "./dashboard.module.css";
export function Button({
  children,
  variant = "secondary",
  className = "",
  ...props
}: ComponentPropsWithRef<"button"> & {
  variant?: "primary" | "secondary" | "danger" | "ghost" | "soft";
}) {
  return (
    <button type="button" className={s.button + " " + s[variant] + " " + className} {...props}>
      {children}
    </button>
  );
}

export type ToastMessage = {
  title: string;
  detail?: string;
  tone?: "success" | "info" | "error";
  action?: { label: string; onClick: () => void };
};

export function Toast({ message, placement = "bottom-right", dismissAfterMs, onDismiss }: {
  message: ToastMessage;
  placement?: "bottom-right" | "top-right" | "bottom-center";
  dismissAfterMs?: number;
  onDismiss: (message: ToastMessage) => void;
}) {
  const { title, detail, tone = "success", action } = message;
  const dismiss = useEffectEvent(onDismiss);

  useEffect(() => {
    if (dismissAfterMs === undefined) return;
    const timer = window.setTimeout(() => dismiss(message), dismissAfterMs);
    return () => window.clearTimeout(timer);
  }, [dismissAfterMs, message]);

  return (
    <div className={s.toast} data-placement={placement} data-tone={tone} role="status">
      <span className={s.toastIcon}><Icon name={tone === "success" ? "check" : "info"} size={17} /></span>
      <p>{title}{detail && <small>{detail}</small>}</p>
      {action && <Button onClick={() => { action.onClick(); onDismiss(message); }}>{action.label}</Button>}
      <Button variant="ghost" aria-label="Dismiss notification" onClick={() => onDismiss(message)}>
        <Icon name="close" size={16} />
      </Button>
    </div>
  );
}

export function Badge({ children, status }: { children?: ReactNode; status: string }) {
  return (
    <span className={s.badge} data-status={status}>
      {children ?? status}
    </span>
  );
}
export function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={s.panel + " " + className}>{children}</section>;
}
export function PageIntro({
  description,
  children,
}: {
  description: string;
  children?: ReactNode;
}) {
  return (
    <div className={s.pageIntro}>
      <p>{description}</p>
      <div className={s.actions}>{children}</div>
    </div>
  );
}
export function Search({
  value,
  onChange,
  placeholder = "Search…",
  label,
  disabled = false,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  label?: string;
  disabled?: boolean;
}) {
  return (
    <div className={s.search}>
      <Icon name="search" size={17} />
      <input
        aria-label={label ?? placeholder}
        type="search"
        disabled={disabled}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
      {value && (
        <button type="button" aria-label="Clear search" disabled={disabled} onClick={() => onChange("")}>
          <Icon name="close" size={14} />
        </button>
      )}
    </div>
  );
}
export function Tabs({
  items,
  value,
  onChange,
  label = "Filter by category",
}: {
  items: { label: string; value: string; count?: number }[];
  value: string;
  onChange: (v: string) => void;
  label?: string;
}) {
  return (
    <div className={s.tabs} role="group" aria-label={label}>
      {items.map((item) => (
        <button
          key={item.value}
          type="button"
          aria-pressed={value === item.value}
          onClick={() => onChange(item.value)}
        >
          {item.label}
          {item.count !== undefined && <span> ({item.count.toLocaleString("en-US")})</span>}
        </button>
      ))}
    </div>
  );
}
export function Empty({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <div className={s.empty}>
      <span className={s.emptyIcon}>
        <Icon name="search" size={24} />
      </span>
      <h3>{title}</h3>
      <p>{description}</p>
      {children}
    </div>
  );
}
export function Pagination({
  page,
  total,
  size,
  onChange,
  hasNext,
  itemCount,
}: {
  page: number;
  total: number;
  size: number;
  onChange: (v: number) => void;
  hasNext?: boolean;
  itemCount?: number;
}) {
  const start = (page - 1) * size;
  const end = itemCount === undefined ? Math.min(page * size, total) : start + itemCount;
  const pages = Math.max(1, Math.ceil(total / size), hasNext === undefined ? 1 : page + Number(hasNext));
  return (
    <div className={s.pagination}>
      <span>
        {end <= start
          ? "0 results"
          : (start + 1).toLocaleString("en-US") +
            "–" +
            end.toLocaleString("en-US") +
            " of " +
            Math.max(end, total).toLocaleString("en-US")}
      </span>
      <div>
        <Button disabled={page <= 1} onClick={() => onChange(page - 1)}>
          Previous
        </Button>
        <span>
          Page {page} of {pages.toLocaleString("en-US")}
        </span>
        <Button disabled={!(hasNext ?? (page < pages))} onClick={() => onChange(page + 1)}>
          Next
        </Button>
      </div>
    </div>
  );
}
export function Modal({
  title,
  subtitle,
  onBack,
  children,
  onClose,
  wide = false,
  className = "",
}: {
  title: string;
  subtitle?: ReactNode;
  onBack?: () => void;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.showModal();
    return () => {
      dialog.close();
      if (previousFocus?.isConnected && previousFocus.getClientRects().length)
        previousFocus.focus();
      else document.getElementById("dashboard-content")?.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={`${s.dialog}${wide ? " " + s.wideDialog : ""} ${className}`}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          const rect = e.currentTarget.getBoundingClientRect();
          if (
            e.clientX < rect.left ||
            e.clientX > rect.right ||
            e.clientY < rect.top ||
            e.clientY > rect.bottom
          )
            onClose();
        }
      }}
    >
      <div className={s.dialogHeader}>
        {onBack && <Button variant="ghost" aria-label="Back" onClick={onBack}>
          <span style={{ transform: "rotate(180deg)" }}><Icon name="arrow" /></span>
        </Button>}
        {subtitle ? <div className={s.dialogHeading}><h2>{title}</h2>{subtitle}</div> : <h2>{title}</h2>}
        <Button variant="ghost" aria-label="Close dialog" onClick={onClose}>
          <Icon name="close" />
        </Button>
      </div>
      <div className={s.dialogBody}>{children}</div>
    </dialog>
  );
}
export function Field({
  label,
  children,
  hint,
  error,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
  /** Shown instead of the hint, in red. */
  error?: string;
}) {
  return (
    <label className={s.field}>
      <span>{label}</span>
      {children}
      {error ? (
        <small className={s.fieldError} role="alert">
          {error}
        </small>
      ) : (
        hint && <small>{hint}</small>
      )}
    </label>
  );
}
export function DemoNote({ children }: { children?: ReactNode }) {
  return (
    <p className={s.demoNote}>
      <Icon name="eye" size={15} />
      {children ?? "Demo workspace · Changes stay in memory and reset on refresh."}
    </p>
  );
}
export function ChannelIcons({ channels }: { channels: ("web" | "email")[] }) {
  return (
    <span className={s.channels}>
      {channels.length === 0
        ? "—"
        : channels.map((c) => (
            <span
              key={c}
              title={c === "web" ? "Website" : "Email"}
              aria-label={c === "web" ? "Website" : "Email"}
            >
              <Icon name={c === "web" ? "copy" : "mailOpen"} size={18} />
            </span>
          ))}
    </span>
  );
}
