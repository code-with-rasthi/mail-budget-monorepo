export type FormCompletion = {
  action: "message" | "page";
  message?: string;
  pageId?: string;
};

export const SUBSCRIBER_ONBOARDING_FORM_ID = "subscriber-onboarding-form";

export function formCompletionResult(
  value: FormCompletion | undefined,
  pages: readonly { id: string; path: string }[] | undefined,
  fallback: { message: string; path?: string },
) {
  const path =
    value?.action === "page"
      ? pages?.find((page) => page.id === value.pageId)?.path
      : value === undefined
        ? fallback.path
        : undefined;
  return {
    path: path && /^\/(?!\/)[^\\\u0000-\u001f\u007f]*$/.test(path) ? path : undefined,
    message: (typeof value?.message === "string" && value.message.trim()) || fallback.message,
  };
}
