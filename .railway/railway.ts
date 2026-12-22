import {
  defineRailway,
  github,
  postgres,
  preserve,
  project,
  type ProjectResourceInput,
  service,
} from "railway/iac";
// Railway records this name as the owner of the service; renaming it needs `railway config partials transfer`.
export const partial = "simon.dev";

// Railway's Postgres sets no public address of its own. Unquoted, a name with a dot resolves to nothing.
const PUBLIC_URL =
  'postgresql://${{"simon.dev-db".PGUSER}}:${{"simon.dev-db".PGPASSWORD}}@${{"simon.dev-db".RAILWAY_TCP_PROXY_DOMAIN}}:${{"simon.dev-db".RAILWAY_TCP_PROXY_PORT}}/${{"simon.dev-db".PGDATABASE}}';

export default defineRailway((ctx) => {
  const production = ctx.isEnvironment("production");
  // Previews share a server in the previews environment instead, which this config leaves alone:
  // a PR's environment would copy one from testing empty.
  const database = production
    ? postgres("simon.dev-db", {
        region: "europe-west4-drams3a",
        volume: { backupSchedules: ["DAILY", "WEEKLY"] },
      })
    : undefined;
  // Builds can't reach the private network.
  if (database) database.networking = { tcpProxies: { "5432": {} } };
  const simonDev = service("simon.dev", {
    source: github("simonkberg/simon.dev", { checkSuites: false }),
    deploy: {
      limitOverride: { containers: { cpu: 1, memoryBytes: 2147483648 } },
      // testing is the template PR previews copy, so they get one replica that sleeps when idle.
      sleepApplication: production ? undefined : true,
    },
    healthcheck: "/health",
    tracing: { enabled: true },
    replicas: { "europe-west4-drams3a": production ? 2 : 1 },
    domains: production ? ["simon.dev"] : [],
    networking: { privateNetworkEndpoint: "simon-dev" },
    env: {
      ANTHROPIC_API_KEY: preserve(),
      DATABASE_PUBLIC_URL: database ? PUBLIC_URL : preserve(),
      DATABASE_URL: database?.env.DATABASE_URL ?? preserve(),
      DISCORD_BOT_TOKEN: preserve(),
      DISCORD_CHANNEL_ID: preserve(),
      DISCORD_GUILD_ID: preserve(),
      LAST_FM_API_KEY: preserve(),
      NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: preserve(),
      SESSION_SECRET: preserve(),
      SESSION_SECRET_PREVIOUS: preserve(),
      // Kept until Turso is no longer the way back.
      TURSO_AUTH_TOKEN: preserve(),
      TURSO_DATABASE_URL: preserve(),
    },
  });

  const resources: ProjectResourceInput[] = [simonDev];
  if (database) resources.push(database);
  // PR previews copy it from testing; CI deploys each PR's bundle analyzer to it.
  if (!production) {
    resources.push(
      service("bundle-analyzer", { deploy: { sleepApplication: true } }),
    );
  }

  return project("simon.dev", { variables: { managed: true }, resources });
});
