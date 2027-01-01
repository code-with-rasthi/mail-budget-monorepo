import { App, Tags } from "aws-cdk-lib";
import { AppStack } from "../lib/app-stack.js";
import { DataStack } from "../lib/data-stack.js";
import { EmailStack } from "../lib/email-stack.js";

const app = new App();
const context = (key: string): string => {
  const value: unknown = app.node.tryGetContext(key);
  if (typeof value !== "string" || !value) throw new Error(`cdk.json context "${key}" is missing`);
  return value;
};

const env = { account: context("account"), region: context("region") };
Tags.of(app).add("project", "moneyvaa");

const domain = context("domain");
const data = new DataStack(app, "MoneyvaaData", {
  env,
  terminationProtection: true,
  appSecretArn: context("appSecretArn"),
  tunnelSecretArn: context("tunnelSecretArn"),
});
const email = new EmailStack(app, "MoneyvaaEmail", { env, domain, terminationProtection: true });
new AppStack(app, "MoneyvaaApp", {
  env,
  data,
  email,
  domain,
  cloudflareZoneId: (app.node.tryGetContext("cloudflareZoneId") as string | undefined) ?? "",
  publinnPlansEnabled: app.node.tryGetContext("publinnPlansEnabled") === true,
  publinnContactEmail: (app.node.tryGetContext("publinnContactEmail") as string | undefined) ?? "",
  readerPaymentFeePercent:
    (app.node.tryGetContext("readerPaymentFeePercent") as number | undefined) ?? 0,
  automations: {
    admission: app.node.tryGetContext("automationsAdmissionEnabled") === true,
    dispatch: app.node.tryGetContext("automationsDispatchEnabled") === true,
    formConfirmation: app.node.tryGetContext("automationsFormConfirmationEnabled") === true,
    screens: app.node.tryGetContext("automationsScreensEnabled") === true,
  },
});
