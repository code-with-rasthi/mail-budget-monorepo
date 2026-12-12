import { resolveResponsiveStyle, type ResponsiveStyle } from "../shared/responsive-style.ts";
import type { Data } from "@puckeditor/core";
import type { BlockStyle } from "@/components/editor/mock-data";
import { marginTopOverlap, type MarginStyle, type MarginOverlap } from "../shared/margin.ts";

export function footerOverlapInsets(placement: MarginStyle): {
  desktop: MarginOverlap;
  phone: MarginOverlap;
} {
  const desktop = marginTopOverlap(placement, "desktop");
  const phone = marginTopOverlap(placement, "phone");
  return { desktop, phone };
}

/** Keep shared footer content clear of an overlapping page edge without changing its saved document. */
export function layoutSharedFooter(data: Data, placement: MarginStyle & ResponsiveStyle): Data {
  const legacy = footerOverlapInsets(placement);
  const desktop = legacy.desktop;
  const tablet = placement.responsive
    ? marginTopOverlap(resolveResponsiveStyle(placement, "tablet"), "desktop")
    : undefined;
  const phone = placement.responsive
    ? marginTopOverlap(resolveResponsiveStyle(placement, "mobile"), "desktop")
    : legacy.phone;
  const first = data.content[0];
  if (!first || (!desktop && !phone && !tablet)) return data;
  const style = (first.props.style ?? {}) as Partial<BlockStyle>;
  return {
    ...data,
    content: [
      {
        ...first,
        props: {
          ...first.props,
          style: {
            ...style,
            paddingTopOverlap:
              typeof desktop === "number" ? { value: desktop, unit: "px" } : desktop,
            ...(tablet !== undefined
              ? {
                  paddingTopTabletOverlap:
                    typeof tablet === "number" ? { value: tablet, unit: "px" } : tablet,
                }
              : {}),
            paddingTopMobileOverlap:
              typeof phone === "number" ? { value: phone, unit: "px" } : phone,
          },
        },
      },
      ...data.content.slice(1),
    ],
  };
}
