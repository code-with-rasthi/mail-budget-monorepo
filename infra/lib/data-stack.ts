import { Duration, RemovalPolicy, Stack, type StackProps } from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as rds from "aws-cdk-lib/aws-rds";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import type { Construct } from "constructs";

/**
 * Punctuation left out of generated passwords: everything except the URL-safe "-._~" (AWS needs
 * at least one punctuation character to remain), so passwords drop into DATABASE_URL unescaped.
 */
const EXCLUDED_PUNCTUATION = " !\"#$%&'()*+,/:;<=>?@[\\]^`{|}";

export interface DataStackProps extends StackProps {
  readonly appSecretArn: string;
  readonly tunnelSecretArn: string;
}

/**
 * The long-lived parts: network, database and secrets. Kept apart from the app stack so
 * redeploying containers never touches the database, and protected from accidental deletion.
 */
export class DataStack extends Stack {
  readonly vpc: ec2.Vpc;
  readonly database: rds.DatabaseInstance;
  /** The database's security group; the app stack opens port 5432 to its own tasks. */
  readonly databaseGroup: ec2.SecurityGroup;
  /** moneyvaa/app: JWT_SECRET and the optional Google and Cloudinary settings. */
  readonly appSecret: secretsmanager.ISecret;
  /** moneyvaa/tunnel: the Cloudflare Tunnel token (TUNNEL_TOKEN). */
  readonly tunnelSecret: secretsmanager.ISecret;

  constructor(scope: Construct, id: string, props: DataStackProps) {
    super(scope, id, props);

    // Public subnets for the load balancer and containers (they get public IPs instead of a
    // NAT gateway, which would cost ~US$35/month); isolated subnets for the database.
    this.vpc = new ec2.Vpc(this, "Vpc", {
      // Named rather than looked up, so synthesizing needs no AWS access.
      availabilityZones: [`${this.region}a`, `${this.region}b`],
      natGateways: 0,
      subnetConfiguration: [
        { name: "public", subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        { name: "data", subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 },
      ],
    });

    this.databaseGroup = new ec2.SecurityGroup(this, "DatabaseGroup", {
      vpc: this.vpc,
      description: "Postgres",
      allowAllOutbound: false,
    });

    const engine = rds.DatabaseInstanceEngine.postgres({
      version: rds.PostgresEngineVersion.VER_17,
    });
    // Postgres 15+ on RDS requires TLS by default. The database is only reachable from our
    // tasks inside the VPC; TLS with certificate checks is a follow-up (needs the RDS CA bundle).
    const parameterGroup = new rds.ParameterGroup(this, "DatabaseParameters", {
      engine,
      parameters: { "rds.force_ssl": "0" },
    });

    this.database = new rds.DatabaseInstance(this, "Database", {
      engine,
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.MICRO),
      vpc: this.vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroups: [this.databaseGroup],
      parameterGroup,
      databaseName: "moneyvaa",
      credentials: rds.Credentials.fromGeneratedSecret("moneyvaa", {
        secretName: "moneyvaa/database",
        excludeCharacters: EXCLUDED_PUNCTUATION,
      }),
      allocatedStorage: 20,
      maxAllocatedStorage: 50,
      storageType: rds.StorageType.GP3,
      storageEncrypted: true,
      multiAz: false,
      publiclyAccessible: false,
      autoMinorVersionUpgrade: true,
      backupRetention: Duration.days(7),
      preferredBackupWindow: "15:00-15:30", // 01:00–01:30 Sydney (AEST)
      preferredMaintenanceWindow: "sun:16:00-sun:16:30",
      deletionProtection: true,
      removalPolicy: RemovalPolicy.SNAPSHOT,
    });

    // Created once outside this stack (see README "Secrets"), so a failed or deleted stack can
    // never remove or overwrite them.
    this.appSecret = secretsmanager.Secret.fromSecretCompleteArn(
      this,
      "AppSecret",
      props.appSecretArn,
    );
    this.tunnelSecret = secretsmanager.Secret.fromSecretCompleteArn(
      this,
      "TunnelSecret",
      props.tunnelSecretArn,
    );
  }
}
