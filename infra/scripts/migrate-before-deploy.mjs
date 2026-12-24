// Runs a release's migrations with its own image while the old version still serves visitors.
// `pnpm migrate` can't do that: until the deploy, its task definition holds the old image.
// Only for migrations that just add things, since the old version keeps using the database.
//
// Usage (from infra/), after `cdk deploy --method=prepare-change-set --change-set-name <release>`
// and a database snapshot named before-<release>:
//   AWS_PROFILE=moneyvaa pnpm migrate:before <release> [--check]
// --check only checks that everything is ready; it changes nothing.
import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const STACK = "MoneyvaaApp";
const REGION = process.env.AWS_REGION || "ap-southeast-2";
const BACKUP_MAX_AGE_HOURS = 24;
const TASK_TIMEOUT_MINUTES = 15;

function fail(message) {
  console.error(message);
  process.exit(1);
}

function aws(...args) {
  try {
    const out = execFileSync("aws", [...args, "--region", REGION, "--output", "json"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 32 * 1024 * 1024,
    });
    return out.trim() ? JSON.parse(out) : null;
  } catch (error) {
    throw new Error(`aws ${args[0]} ${args[1]}: ${String(error.stderr || error.message).trim()}`);
  }
}

function checkBackup(name) {
  const [backup] = aws("rds", "describe-db-snapshots", "--db-snapshot-identifier", name).DBSnapshots;
  if (backup.Status !== "available") throw new Error(`The backup ${name} isn't ready yet (${backup.Status}).`);
  const hours = (Date.now() - Date.parse(backup.SnapshotCreateTime)) / 3_600_000;
  if (hours > BACKUP_MAX_AGE_HOURS)
    throw new Error(`The backup ${name} is ${Math.round(hours)} hours old. Take a new one.`);
}

/** The migration image of the version that waits in the change set. */
function newImage(changeSet) {
  const target = ["--stack-name", STACK, "--change-set-name", changeSet];
  const { ExecutionStatus } = aws("cloudformation", "describe-change-set", ...target);
  if (ExecutionStatus !== "AVAILABLE")
    throw new Error(`The change set ${changeSet} can't be started (${ExecutionStatus}).`);
  const { TemplateBody } = aws("cloudformation", "get-template", ...target);
  const template = typeof TemplateBody === "string" ? JSON.parse(TemplateBody) : TemplateBody;
  const tasks = Object.entries(template.Resources).filter(
    ([id, resource]) => id.startsWith("MigrateTask") && resource.Type === "AWS::ECS::TaskDefinition",
  );
  if (tasks.length !== 1) throw new Error(`Expected one migration task in the change set, found ${tasks.length}.`);
  const { Image } = tasks[0][1].Properties.ContainerDefinitions[0];
  const image = (Image["Fn::Sub"] ?? Image).toString().replace("${AWS::URLSuffix}", "amazonaws.com");
  if (!/^[\w.-]+\/[\w./-]+:[\w.-]+$/.test(image)) throw new Error(`Can't read the migration image: ${image}`);
  return image;
}

function stackOutputs() {
  const { Outputs } = aws("cloudformation", "describe-stacks", "--stack-name", STACK).Stacks[0];
  return Object.fromEntries(Outputs.map((o) => [o.OutputKey, o.OutputValue]));
}

/** The live migration task with only the image swapped, under a name of its own. */
function taskWith(definition, image) {
  const { taskRoleArn, executionRoleArn, networkMode, volumes, placementConstraints, requiresCompatibilities, cpu, memory, runtimePlatform } = definition;
  const [container, ...others] = definition.containerDefinitions;
  return {
    family: `${definition.family}-before-deploy`,
    containerDefinitions: [{ ...container, image }, ...others],
    taskRoleArn, executionRoleArn, networkMode, volumes, placementConstraints, requiresCompatibilities, cpu, memory, runtimePlatform,
  };
}

async function run(outputs, definition, image) {
  const cluster = outputs.ClusterName;
  const { taskDefinitionArn } = aws(
    "ecs", "register-task-definition", "--cli-input-json", JSON.stringify(taskWith(definition, image)),
  ).taskDefinition;
  try {
    const network = `awsvpcConfiguration={subnets=[${outputs.MigrateSubnets}],securityGroups=[${outputs.MigrateSecurityGroup}],assignPublicIp=ENABLED}`;
    const started = aws(
      "ecs", "run-task", "--cluster", cluster, "--task-definition", taskDefinitionArn,
      "--launch-type", "FARGATE", "--network-configuration", network,
    );
    const taskArn = started.tasks[0]?.taskArn;
    if (!taskArn) throw new Error(`The migration task didn't start: ${JSON.stringify(started.failures)}`);
    const deadline = Date.now() + TASK_TIMEOUT_MINUTES * 60_000;
    let task;
    do {
      if (Date.now() > deadline) throw new Error(`The migration is still running. Don't deploy; check the task ${taskArn}.`);
      await sleep(4_000);
      task = aws("ecs", "describe-tasks", "--cluster", cluster, "--tasks", taskArn).tasks[0];
    } while (task.lastStatus !== "STOPPED");
    printLogs(definition.containerDefinitions[0], taskArn);
    const { exitCode, reason } = task.containers[0];
    if (exitCode !== 0)
      throw new Error(`The migration failed (exit code ${exitCode ?? "none"}). Don't deploy. ${reason ?? task.stoppedReason ?? ""}`);
  } finally {
    aws("ecs", "deregister-task-definition", "--task-definition", taskDefinitionArn);
  }
}

function printLogs(container, taskArn) {
  const options = container.logConfiguration.options;
  const stream = [options["awslogs-stream-prefix"], container.name, taskArn.split("/").pop()].join("/");
  try {
    const { events } = aws("logs", "get-log-events", "--log-group-name", options["awslogs-group"], "--log-stream-name", stream, "--start-from-head");
    for (const event of events) console.log("  " + event.message);
  } catch (error) {
    console.error(`Couldn't read the migration's log. ${error.message}`);
  }
}

const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
const names = args.filter((arg) => arg !== "--check");
if (names.length !== 1 || !/^[a-zA-Z][a-zA-Z0-9-]*$/.test(names[0]))
  fail("Usage: pnpm migrate:before <release> [--check]");
const [release] = names;

try {
  checkBackup(`before-${release}`);
  const image = newImage(release);
  const outputs = stackOutputs();
  const { taskDefinition } = aws("ecs", "describe-task-definition", "--task-definition", outputs.MigrateTaskFamily);
  console.log(`Backup before-${release} is ready. Migration image: …${image.slice(-12)}`);
  if (checkOnly) {
    console.log("Ready. Nothing was changed.");
  } else {
    console.log("Running the migrations…");
    await run(outputs, taskDefinition, image);
    console.log(`Migrations applied. Start the new version with:
  aws cloudformation execute-change-set --region ${REGION} --stack-name ${STACK} --change-set-name ${release}`);
  }
} catch (error) {
  fail(error.message);
}
