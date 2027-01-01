/* eslint-disable @next/next/no-img-element */
"use client";

import { useState, type ComponentProps } from "react";
import { responsiveImageSources } from "@/lib/responsive-images";

type Props = Pick<ComponentProps<"img">, "className" | "width" | "height"> & {
  src: string;
  alt: string;
  sizes: string;
  resize?: boolean;
};

export function ResponsiveWebImage({ src, alt, sizes, resize = true, ...props }: Props) {
  const [failedSrc, setFailedSrc] = useState<string>();
  const sources = !resize || failedSrc === src ? { src } : responsiveImageSources(src);
  const retryOriginal = () => setFailedSrc(src);

  return (
    <img
      {...props}
      alt={alt}
      loading="lazy"
      sizes={sources.srcSet ? sizes : undefined}
      {...sources}
      onError={sources.srcSet ? retryOriginal : undefined}
      ref={sources.srcSet ? (image) => {
        // A cached error can arrive before React hydrates the image.
        if (image?.complete && image.currentSrc && !image.naturalWidth) retryOriginal();
      } : undefined}
    />
  );
}
