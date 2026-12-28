import type { NewsletterData } from "@/puck/newsletter/model";
import { audienceChanges, segmentAudience } from "./campaign-audience-model.ts";

export function segmentEmailDraft({
  subject, preheader, templateId, segmentId, email,
}: {
  subject: string;
  preheader: string;
  templateId: string;
  segmentId?: string;
  email: NewsletterData;
}) {
  const title = subject.trim();
  const excerpt = preheader.trim();
  const emailLayout: NewsletterData = {
    ...email,
    root: {
      ...email.root,
      props: {
        subject: "",
        preheader: "",
        ...email.root.props,
        subjectOverride: title,
        preheaderOverride: excerpt,
      },
    },
  };
  return {
    title,
    excerpt,
    publishOnWeb: !segmentId,
    sendEmail: true,
    emailTemplateId: templateId,
    emailLayout,
    ...(segmentId && audienceChanges(segmentAudience(segmentId))),
  };
}
