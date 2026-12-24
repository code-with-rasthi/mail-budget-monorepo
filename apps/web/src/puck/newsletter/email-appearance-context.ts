"use client";

import { createContext, useContext } from "react";
import type { EmailAppearance } from "./email-appearance";

export const EmailAppearanceContext = createContext<EmailAppearance | undefined>(undefined);
export const useEmailAppearance = () => useContext(EmailAppearanceContext);
