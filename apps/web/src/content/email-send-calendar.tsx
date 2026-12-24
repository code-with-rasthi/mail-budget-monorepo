"use client";

import { useState } from "react";
import { EditorIcon } from "../components/editor/editor-icon";
import styles from "./email-delivery-dialog.module.css";

const calendarMonth = new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" });
const calendarDay = new Intl.DateTimeFormat("en", { dateStyle: "full", timeZone: "UTC" });
const weekdays = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const monthOf = (date: string) => new Date(`${date.slice(0, 7)}-01T00:00:00Z`);

export function EmailSendCalendar({ date, min, onChange }: { date: string; min: string; onChange: (value: string) => void }) {
  const [month, setMonth] = useState(() => monthOf(date));
  const offset = (month.getUTCDay() + 6) % 7;
  const year = month.getUTCFullYear();
  const monthIndex = month.getUTCMonth();
  const length = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const changeMonth = (step: number) => setMonth(new Date(Date.UTC(year, monthIndex + step, 1)));

  return (
    <div className={styles.calendar} role="group" aria-label="Send date">
      <div className={styles.month}>
        <strong aria-live="polite">{calendarMonth.format(month)}</strong>
        <div>
          <button type="button" aria-label="Previous month" disabled={month <= monthOf(min)} onClick={() => changeMonth(-1)}>
            <EditorIcon name="chevron" size={15} style={{ transform: "rotate(90deg)" }} />
          </button>
          <button type="button" aria-label="Next month" onClick={() => changeMonth(1)}>
            <EditorIcon name="chevron" size={15} style={{ transform: "rotate(-90deg)" }} />
          </button>
        </div>
      </div>
      <div className={styles.days}>
        {weekdays.map((label) => <span key={label} aria-hidden="true">{label}</span>)}
        {Array.from({ length: offset }, (_, index) => <span key={`blank-${index}`} aria-hidden="true" />)}
        {Array.from({ length }, (_, index) => {
          const day = new Date(Date.UTC(year, monthIndex, index + 1));
          const key = day.toISOString().slice(0, 10);
          return <button type="button" key={key} aria-label={calendarDay.format(day)} aria-pressed={key === date}
            disabled={key < min} onClick={() => onChange(key)}>{index + 1}</button>;
        })}
      </div>
    </div>
  );
}
