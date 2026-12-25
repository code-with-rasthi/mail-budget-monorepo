"use client";

import { useId, type ChangeEventHandler, type ComponentProps } from "react";
import s from "./dashboard.module.css";

export function SettingsSwitch(props: Omit<ComponentProps<"input">, "className" | "role" | "type">) {
  return <input {...props} type="checkbox" role="switch" className={s.settingsSwitch} />;
}

export function SettingsToggle({ title, description, checked, disabled, onChange }: {
  title: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: ChangeEventHandler<HTMLInputElement>;
}) {
  const id = useId();
  return (
    <label className={s.notificationRow + " " + s.settingsToggle}>
      <span>
        <strong id={id}>{title}</strong>
        <small id={id + "-description"}>{description}</small>
      </span>
      <SettingsSwitch
        aria-labelledby={id}
        aria-describedby={id + "-description"}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
      />
    </label>
  );
}
