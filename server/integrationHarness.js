import assert from "node:assert/strict";
import crypto from "node:crypto";

import pg from "pg";

export const testDatabaseUrl = process.env.TEST_DATABASE_URL || "";
export const INTEGRATION_SERVICE_TOKEN = "local-integration-service-token";
export const INTEGRATION_APP_PASSWORD = "local-integration-password";
export const INTEGRATION_INVITE_CODE = "local-integration-invite";

const localHosts = new Set(["localhost", "127.0.0.1", "::1"]);

export async function request(baseUrl, path, { method = "GET", token = "", serviceToken = "", body } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(serviceToken ? { "X-Service-Token": serviceToken } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json();
  return { response, payload };
}

/**
 * Create a throw-away database on the local TEST_DATABASE_URL server, start the API on it
 * and register cleanup on the test context. Returns the base URL of the running server.
 */
export async function startIntegrationServer(t, { env = {} } = {}) {
  const adminUrl = new URL(testDatabaseUrl);
  assert.ok(localHosts.has(adminUrl.hostname), "Integration tests only accept a local TEST_DATABASE_URL.");

  const databaseName = `fiches_test_${crypto.randomBytes(6).toString("hex")}`;
  const { Pool } = pg;
  const admin = new Pool({ connectionString: adminUrl.toString() });
  await admin.query(`CREATE DATABASE "${databaseName}"`);

  let appPool;
  let server;
  t.after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (appPool) await appPool.end();
    await admin.query(
      "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()",
      [databaseName]
    );
    await admin.query(`DROP DATABASE IF EXISTS "${databaseName}"`);
    await admin.end();
  });

  Object.assign(process.env, {
    SERVER_IMPORT_ONLY: "true",
    AUTH_DISABLED: "false",
    LEGACY_LOGIN_ENABLED: "true",
    APP_PASSWORD: INTEGRATION_APP_PASSWORD,
    AUTH_TOKEN_SECRET: "local-integration-signing-secret",
    FICHES_SERVICE_TOKEN: INTEGRATION_SERVICE_TOKEN,
    REGISTRATION_ENABLED: "true",
    REGISTRATION_INVITE_CODE: INTEGRATION_INVITE_CODE,
    DEFAULT_TENANT_ID: "00000000-0000-4000-8000-000000000001",
    DEFAULT_TENANT_SLUG: "tenant-a",
    DEFAULT_TENANT_NAME: "Tenant A",
    PGHOST: adminUrl.hostname,
    PGPORT: adminUrl.port || "5432",
    PGUSER: decodeURIComponent(adminUrl.username),
    PGPASSWORD: decodeURIComponent(adminUrl.password),
    PGDATABASE: databaseName,
    EMAIL_PROVIDER: "none",
    ...env,
  });

  const serverModule = await import(`./index.js?integration=${Date.now()}-${crypto.randomUUID()}`);
  appPool = serverModule.pool;
  server = await serverModule.startServer(0);
  const address = server.address();
  assert.ok(address && typeof address === "object");
  // E-mails gardés en mémoire quand le test démarre avec EMAIL_PROVIDER=memory.
  return { baseUrl: `http://127.0.0.1:${address.port}`, pool: appPool, emailOutbox: serverModule.emailService.outbox };
}

export async function loginLegacy(baseUrl) {
  const login = await request(baseUrl, "/api/auth/login", {
    method: "POST",
    body: { password: INTEGRATION_APP_PASSWORD },
  });
  assert.equal(login.response.status, 200);
  return login.payload.token;
}

export async function registerTenant(baseUrl, { email, organizationName }) {
  const registration = await request(baseUrl, "/api/auth/register", {
    method: "POST",
    body: {
      inviteCode: INTEGRATION_INVITE_CODE,
      email,
      password: "tenant-password-123",
      displayName: organizationName,
      organizationName,
    },
  });
  assert.equal(registration.response.status, 201);
  return { token: registration.payload.token, tenantId: registration.payload.tenant.id };
}
