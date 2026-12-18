#!/bin/sh
# Runs `prisma migrate deploy` as a one-off Fargate task, waits, and fails if it fails.
# Usage (from infra/): AWS_PROFILE=moneyvaa pnpm migrate
set -eu
REGION="${AWS_REGION:-ap-southeast-2}"
STACK=MoneyvaaApp

output() {
  aws cloudformation describe-stacks --region "$REGION" --stack-name "$STACK" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}

CLUSTER=$(output ClusterName)
TASK=$(output MigrateTaskFamily)
SUBNETS=$(output MigrateSubnets)
GROUP=$(output MigrateSecurityGroup)

echo "Running migrations ($TASK on $CLUSTER)…"
ARN=$(aws ecs run-task --region "$REGION" --cluster "$CLUSTER" --task-definition "$TASK" \
  --launch-type FARGATE \
  --network-configuration "awsvpcConfiguration={subnets=[$SUBNETS],securityGroups=[$GROUP],assignPublicIp=ENABLED}" \
  --query 'tasks[0].taskArn' --output text)

aws ecs wait tasks-stopped --region "$REGION" --cluster "$CLUSTER" --tasks "$ARN"
CODE=$(aws ecs describe-tasks --region "$REGION" --cluster "$CLUSTER" --tasks "$ARN" \
  --query 'tasks[0].containers[0].exitCode' --output text)

if [ "$CODE" = "0" ]; then
  echo "Migrations applied."
else
  echo "Migrations failed (exit code $CODE). Logs: CloudWatch log group MoneyvaaApp-MigrateLogs*" >&2
  exit 1
fi
