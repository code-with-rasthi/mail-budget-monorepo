export type CampaignTier = "EVERYONE" | "FREE" | "PAID";

export type CampaignAudience = {
  audience: CampaignTier;
  emailIncludeSegments: string[];
  emailExcludeSegments: string[];
};

export type AudienceSegment = { id: string; name: string; members?: number };

/** Who gets the email. Who can read the post on the website is `POST_ACCESS`. */
export const campaignTiers = {
  EVERYONE: "All subscribers",
  FREE: "Free subscribers",
  PAID: "Paid subscribers",
} satisfies Record<CampaignTier, string>;

export const MAX_CAMPAIGN_SEGMENTS = 20;

/** A whole tier replaces inclusions. Exclusions still apply, including on Select all. */
export function chooseCampaignAudience(current: CampaignAudience, choice: CampaignTier | string[]): CampaignAudience {
  return typeof choice === "string"
    ? { ...current, audience: choice, emailIncludeSegments: [] }
    : { ...current, emailIncludeSegments: choice };
}

export function segmentAudience(id: string): CampaignAudience {
  return { audience: "EVERYONE", emailIncludeSegments: [id], emailExcludeSegments: [] };
}

export function retargetDraftAudience(audience: CampaignAudience, id: string) {
  if (audience.emailExcludeSegments.some((excluded) => excluded.toLowerCase() === id.toLowerCase())) return null;
  return { ...audience, emailIncludeSegments: [id] };
}

export function audienceChanges({ audience, ...segments }: CampaignAudience, updateTier = true) {
  return { ...(updateTier ? { emailAudience: audience } : {}), ...segments };
}

export function sameCampaignAudience(first: CampaignAudience, second: CampaignAudience) {
  const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id));
  return first.audience === second.audience
    && sameIds(first.emailIncludeSegments, second.emailIncludeSegments)
    && sameIds(first.emailExcludeSegments, second.emailExcludeSegments);
}

export function needsWholeTierConfirmation(previous: CampaignAudience, next: CampaignAudience) {
  return previous.emailIncludeSegments.length > 0 && next.emailIncludeSegments.length === 0;
}

export function missingAudienceSegments(audience: CampaignAudience, segments: AudienceSegment[]) {
  const available = new Set(segments.map(({ id }) => id));
  return [...new Set([...audience.emailIncludeSegments, ...audience.emailExcludeSegments])]
    .filter((id) => !available.has(id));
}

/**
 * The rows of one list as it opens: selections that are gone first, then the
 * other selections. `opened` is the selection at that moment, so rows stay put
 * while someone ticks them.
 */
export function audienceRows(segments: AudienceSegment[], opened: string[]) {
  const available = new Set(segments.map(({ id }) => id));
  return [
    ...opened.filter((id) => !available.has(id))
      .map((id) => ({ id, name: "Unavailable segment", members: undefined, unavailable: true })),
    ...segments.filter(({ id }) => opened.includes(id)),
    ...segments.filter(({ id }) => !opened.includes(id)),
  ] as (AudienceSegment & { unavailable?: boolean })[];
}

export function audienceLabel(audience: CampaignAudience, segments?: AudienceSegment[]) {
  const names = (ids: string[]) => ids.map((id) =>
    segments?.find((segment) => segment.id === id)?.name ?? (segments ? "Unavailable segment" : "Selected segment"),
  );
  const included = names(audience.emailIncludeSegments);
  const excluded = names(audience.emailExcludeSegments);
  return {
    label: included.length ? included.join(", ") : campaignTiers[audience.audience],
    details: [
      included.length > 0 && (audience.audience === "EVERYONE" ? "All plans" : campaignTiers[audience.audience]),
      excluded.length > 0 && `Excluding ${excluded.join(", ")}`,
    ].filter(Boolean).join(" · "),
  };
}

export const readerCount = (count: number, sample = false) =>
  `${count.toLocaleString()} ${sample ? "sample " : ""}${count === 1 ? "reader" : "readers"}`;

export type CampaignAudienceStatus = {
  /** Sample segments and readers, which no email may go to. */
  sample?: boolean;
  saving: boolean;
  saveError?: string;
  missing: boolean;
  error?: string;
  /** Unset until this exact selection has been counted. */
  count?: number;
  /** Why the owner's Publinn plan stops emails to readers. */
  paused?: string;
};

export function audienceBlocker({ sample, saving, saveError, missing, error, count, paused }: CampaignAudienceStatus): { message: string; pending?: boolean } | undefined {
  if (sample) return { message: "This audience is sample data, so this email can’t be sent." };
  if (saving) return { message: "Saving the audience…", pending: true };
  if (saveError) return { message: "Your audience change wasn’t saved. Open “Who gets it” to try again, or cancel there to keep the current audience." };
  if (missing) return { message: "This audience uses a segment that’s no longer available. Choose who gets it again." };
  if (error) return { message: "The readers in this audience couldn’t be counted." };
  if (count === undefined) return { message: "Counting readers…", pending: true };
  if (paused) return { message: paused };
  if (count === 0) return { message: "There are no eligible readers in this audience." };
}
