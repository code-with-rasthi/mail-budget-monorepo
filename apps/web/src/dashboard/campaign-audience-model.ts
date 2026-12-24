export type CampaignTier = "EVERYONE" | "FREE" | "PAID";

export type CampaignAudience = {
  audience: CampaignTier;
  emailIncludeSegments: string[];
  emailExcludeSegments: string[];
};

export type AudienceSegment = { id: string; name: string; members?: number };

export const campaignTiers = {
  EVERYONE: "Everyone",
  FREE: "Free readers",
  PAID: "Paid readers",
} satisfies Record<CampaignTier, string>;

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
