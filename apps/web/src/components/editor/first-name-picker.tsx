"use client";

import { createContext, useState } from "react";
import { FIRST_NAME_LIMIT } from "../../puck/shared/first-name";
import { PickerPopover } from "./picker-popover";
import styles from "./formatting-toolbar.module.css";

export const PostFirstNameContext = createContext({ enabled: false, added: false });

export function FirstNamePicker({ anchor, fallback, onSave, onRemove, onClose }: {
  anchor: HTMLElement;
  fallback: string;
  onSave: (fallback: string) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(fallback);
  return (
    <PickerPopover anchor={anchor} title="First name" className={styles.firstNamePicker} onClose={onClose}>
      <form onSubmit={(event) => { event.preventDefault(); onSave(value); }}>
        <label>
          If we do not know it, write
          <input data-picker-focus value={value} maxLength={FIRST_NAME_LIMIT}
            onChange={(event) => setValue(event.target.value)} />
        </label>
        <div className={styles.firstNameActions}>
          <button type="button" onClick={onRemove}>Remove</button>
          <button type="submit">Save</button>
        </div>
      </form>
    </PickerPopover>
  );
}
