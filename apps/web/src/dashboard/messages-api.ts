import { api } from "@/lib/api";
import type { FormSummary, Message, ReceiverList } from "./messages";

const base = (publicationId: string) => "/publications/" + encodeURIComponent(publicationId);
const form = (publicationId: string, formId: string) =>
  base(publicationId) + "/forms/" + encodeURIComponent(formId);
const receivers = (publicationId: string) => base(publicationId) + "/form-receivers";

export const listForms = (publicationId: string) =>
  api<{ items: FormSummary[] }>(base(publicationId) + "/forms").then(({ items }) => items);

export const setFormPaused = (publicationId: string, formId: string, paused: boolean) =>
  api<FormSummary>(form(publicationId, formId), {
    method: "PATCH",
    body: { acceptingSubmissions: !paused },
  });

export const listMessages = (publicationId: string, formId: string, cursor?: string | null) =>
  api<{ items: Message[]; nextCursor: string | null }>(
    form(publicationId, formId) +
      "/submissions?limit=20" +
      (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
  );

export const getMessage = (publicationId: string, formId: string, messageId: string) =>
  api<Message>(form(publicationId, formId) + "/submissions/" + encodeURIComponent(messageId));

export const deleteMessage = (publicationId: string, formId: string, messageId: string) =>
  api<void>(form(publicationId, formId) + "/submissions/" + encodeURIComponent(messageId), {
    method: "DELETE",
  });

/** `confirmationSent`: null when the address needs no confirmation, false when the email failed. */
export type ReceiverChange = ReceiverList & { confirmationSent?: boolean | null };

export const listReceivers = (publicationId: string) => api<ReceiverList>(receivers(publicationId));

export const setReceiversEnabled = (publicationId: string, enabled: boolean) =>
  api<ReceiverChange>(receivers(publicationId), { method: "PATCH", body: { enabled } });

export const addReceiver = (publicationId: string, email: string) =>
  api<ReceiverChange>(receivers(publicationId), { method: "POST", body: { email } });

export const resendConfirmation = (publicationId: string, id: string) =>
  api<ReceiverChange>(receivers(publicationId) + "/" + encodeURIComponent(id) + "/confirmation", {
    method: "POST",
  });

export const removeReceiver = (publicationId: string, id: string) =>
  api<ReceiverChange>(receivers(publicationId) + "/" + encodeURIComponent(id), { method: "DELETE" });
