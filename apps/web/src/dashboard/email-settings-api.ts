import { api } from "@/lib/api";

export interface EmailSettings {
  fromName: string;
  fromEmail: string | null;
  replyToEmail: string | null;
  defaultTemplateId: string | null;
  trackOpens: boolean;
  trackClicks: boolean;
  showReadOnline: boolean;
  paywallPreview: boolean;
}

export type EmailSettingsUpdate = Partial<Omit<EmailSettings, "fromEmail">>;

function settingsUrl(publicationId: string) {
  return "/publications/" + encodeURIComponent(publicationId) + "/email-settings";
}

export function getEmailSettings(publicationId: string) {
  return api<EmailSettings>(settingsUrl(publicationId));
}

export function saveEmailSettings(publicationId: string, values: EmailSettingsUpdate) {
  return api<EmailSettings>(settingsUrl(publicationId), { method: "PATCH", body: values });
}
