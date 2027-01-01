/**
 * The last test of each automation. The API has no list of tests, and a test with real waits can
 * take days, so the browser keeps its id. Without local storage it is only known until the window closes.
 */
const key = (personId: string, automationId: string) => `publinn-automation-test:${personId}:${automationId}`;

export function lastTest(personId: string, automationId: string) {
  try {
    return localStorage.getItem(key(personId, automationId));
  } catch {
    return null;
  }
}
export function keepLastTest(personId: string, automationId: string, testId: string | null) {
  try {
    if (testId) localStorage.setItem(key(personId, automationId), testId);
    else localStorage.removeItem(key(personId, automationId));
  } catch {
    // The test itself goes on without it.
  }
}
