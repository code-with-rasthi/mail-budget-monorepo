import type { Data } from "@puckeditor/core";
import { websiteStyle } from "../../puck/website/model.ts";
import type { BlockStyle } from "./mock-data";

export const MY_ACCOUNT = "my-account";
export const MY_ACCOUNT_PATH = "/my-account";
export const ACCOUNT_PANEL = "AccountPanel";
export type AccountTier = "free" | "paid";
export type AccountPreviewState = AccountTier | "signed-out";

export const accountLabels = {
  profile: "Profile",
  name: "Name",
  email: "Email address",
  subscription: "Subscription",
  plan: "Plan",
  status: "Status",
  emails: "Email updates",
  unsubscribe: "Unsubscribe",
  updateCard: "Update card",
  cancel: "Cancel plan",
  signOut: "Sign out",
};

/** Websites saved before readers could cancel have no "Update card", and our earlier words for cancelling. */
export const currentLabels = (saved: Partial<typeof accountLabels>): typeof accountLabels => ({
  ...accountLabels,
  ...saved,
  ...(saved.cancel === "Cancel paid plan" ? { cancel: accountLabels.cancel } : {}),
});

export const accountDesign = {
  headingColor: "#17263D",
  headingSize: 19,
  labelColor: "#657288",
  dividerColor: "#E2E8F0",
  sectionGap: 24,
  buttonBackground: "#17263D",
  buttonColor: "#FFFFFF",
  buttonRadius: 8,
  buttonSize: 14,
  actionColor: "#A73D2C",
};

export type AccountPanelProps = {
  name: string;
  style: BlockStyle;
  labels: typeof accountLabels;
  design: typeof accountDesign;
};

export function defaultAccountPage(): Data {
  const shared = (part: "header" | "footer") => ({
    type: "SitePart",
    props: { id: "account-" + part, name: "Global " + part, part, style: websiteStyle("SitePart") },
  });
  return {
    root: { props: { title: "My account", background: "#F7F9FC", contentWidth: 1120, gutter: 24 } } as Data["root"],
    content: [
      shared("header"),
      {
        type: "Heading",
        props: {
          id: "account-heading", name: "My account", text: "My account", level: "h1",
          style: websiteStyle("Heading", {
            align: "center", fontSize: 36, weight: "Semibold", color: "#17263D",
            marginTop: 56, marginBottom: 24, responsive: { mobile: { fontSize: 28, marginTop: 32 } },
          }),
        },
      },
      {
        type: ACCOUNT_PANEL,
        props: {
          id: "account-panel", name: "Account panel", labels: { ...accountLabels }, design: { ...accountDesign },
          style: websiteStyle("Form", {
            outerGutter: true, maxWidth: 680, marginBottom: 64,
            padding: 32, background: "#FFFFFF", color: "#17263D", fontSize: 16, lineHeight: 1.5,
            borderWidth: 1, borderColor: "#E2E8F0", radius: 16, shadow: "Soft",
            responsive: { mobile: { padding: 20, marginBottom: 32 } },
          }),
        },
      },
      shared("footer"),
    ],
  };
}

export function accountPageFromHeader(header: Data): Data {
  const settings = header.root.props as { myAccount?: Data } | undefined;
  return settings?.myAccount ?? defaultAccountPage();
}
