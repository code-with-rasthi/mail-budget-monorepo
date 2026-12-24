import { API_URL, ApiError } from "./api";

export async function submitPublishedForm(formId: string, body: string, requestId: string) {
  const response = await fetch(
    `${API_URL}/v1/public/forms/${encodeURIComponent(formId)}/submissions`,
    {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/json", "Idempotency-Key": requestId },
      body,
    },
  );
  if (response.ok) return;
  const problem = await response.json().catch(() => null);
  throw new ApiError(
    response.status,
    problem?.code ?? "submission_failed",
    problem?.message ?? "We couldn't save your response. Please try again.",
    Array.isArray(problem?.fieldErrors) ? problem.fieldErrors : [],
  );
}
