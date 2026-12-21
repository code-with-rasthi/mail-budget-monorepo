"use client";

import { useId, type ChangeEventHandler } from "react";
import s from "./dashboard.module.css";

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
      <input
        type="checkbox"
        role="switch"
        className={s.settingsSwitch}
        aria-labelledby={id}
        aria-describedby={id + "-description"}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
      />
    </label>
  );
}
