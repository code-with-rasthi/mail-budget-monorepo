"use client";
import { createContext, useContext } from "react";
import type { WebsiteTemplate } from "@/puck/website/templates/template-model";
export const WebsiteTemplateContext = createContext<WebsiteTemplate | undefined>(undefined);
export const useWebsiteTemplate = () => useContext(WebsiteTemplateContext);
