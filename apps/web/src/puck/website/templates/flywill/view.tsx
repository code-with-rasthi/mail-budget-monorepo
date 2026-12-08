"use client";
import { Render } from "@puckeditor/core";
import { websiteConfig } from "../../config";
import { WebsiteEnvironmentContext } from "../../environment";
import { demoArticles } from "./data";
import { flywillWebsite, flywillHeader, flywillFooter } from "./document";
export function FlywillView() {
  return (
    <WebsiteEnvironmentContext.Provider
      value={{
        articles: demoArticles,
        publicationId: "flywill",
        editing: false,
        parts: { header: flywillHeader, footer: flywillFooter },
      }}
    >
      <Render config={websiteConfig} data={flywillWebsite} />
    </WebsiteEnvironmentContext.Provider>
  );
}
