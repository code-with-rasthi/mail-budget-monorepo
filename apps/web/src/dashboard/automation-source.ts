/** "demo" shows the Automations screens with sample data kept in the browser. Any other value hides them. */
export const automationsAvailable = process.env.NEXT_PUBLIC_AUTOMATIONS === "demo";
/** Ends every message that says an email went out, as long as none really does. */
export const sampleNote = " This is a sample, so no real email goes out.";
