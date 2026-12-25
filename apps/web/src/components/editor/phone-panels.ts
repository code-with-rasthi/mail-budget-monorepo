import { useState, useSyncExternalStore } from "react";

/** Too narrow for the canvas and a panel side by side. Tablets keep the wider layout. */
const PHONE = "(max-width: 600px)";
export type PhonePanel = "none" | "side" | "settings";

/** What is open: on a phone one panel at most, over the canvas; otherwise the side panel's own setting. */
export function openPanels(phone: boolean, phonePanel: PhonePanel, sideOpen: boolean) {
  return phone
    ? { side: phonePanel === "side", settings: phonePanel === "settings" }
    : { side: sideOpen, settings: true };
}

function watchPhone(changed: () => void) {
  const query = window.matchMedia(PHONE);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
}

export function useEditorPanels() {
  const phone = useSyncExternalStore(watchPhone, () => window.matchMedia(PHONE).matches, () => false);
  const [phonePanel, setPhonePanel] = useState<PhonePanel>("none");
  const [sideOpen, setSideOpen] = useState(true);
  return {
    phone,
    open: openPanels(phone, phonePanel, sideOpen),
    /** For the shell element: turns the phone layout on. */
    phonePanel: phone ? phonePanel : undefined,
    setSide: (open: boolean) => (phone ? setPhonePanel(open ? "side" : "none") : setSideOpen(open)),
    /** Only a phone hides the settings, so elsewhere this does nothing. */
    setSettings: (open: boolean) => { if (phone) setPhonePanel(open ? "settings" : "none"); },
  };
}
export type EditorPanels = ReturnType<typeof useEditorPanels>;
