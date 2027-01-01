import { cloudlineAssets as assets } from "./assets";
import { defaultMenu, demoVideos } from "./data";

// These belong to this design, rather than the shared Puck component registry.
export const cloudlineBlockDefaults: Record<string, Record<string, unknown>> = {
  Menu: { items: defaultMenu },
  Posts: { dataSource: "shared-demo" },
  Carousel: { videos: demoVideos, dataSource: "shared-demo" },
  Logo: { src: assets.logo },
  SubscribeForm: { icon: assets.arrow },
  SocialLinks: {
    items: [
      { label: "Instagram", icon: assets.instagram, href: "https://www.instagram.com/" },
      { label: "LinkedIn", icon: assets.linkedin, href: "https://www.linkedin.com/" },
      { label: "Facebook", icon: assets.facebook, href: "https://www.facebook.com/" },
    ],
  },
};
