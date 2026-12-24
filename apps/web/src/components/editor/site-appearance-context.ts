"use client";

import { createContext, useContext } from "react";
import type { SiteAppearance } from "@/puck/website/site-appearance";

export const SiteAppearanceInspectorContext = createContext<SiteAppearance | null>(null);
export const useSiteAppearanceInspector = () => useContext(SiteAppearanceInspectorContext);
