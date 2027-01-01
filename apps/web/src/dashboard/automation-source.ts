const mode = process.env.NEXT_PUBLIC_AUTOMATIONS;
/** "api": the Automations screens use the API. What only the samples have is not shown. */
export const automationsConnected = mode === "api";
/** "demo" shows the screens with sample data kept in the browser. Any other value hides them. */
export const automationsAvailable = automationsConnected || mode === "demo";
/** Ends every sample message that says an email went out. Empty when they really do. */
export const sampleNote = automationsConnected ? "" : " This is a sample, so no real email goes out.";
