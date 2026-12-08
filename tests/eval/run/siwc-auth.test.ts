import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { chmod, readFile, readdir, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vite-plus/test";

import { signInWithChatGPT } from "../../../eval/run/siwc-auth.js";
import { createTempDirectory } from "../support/temp-directory.js";

const loopbackFetch = fetch;
const server = setupServer();
const issuer = "https://auth.openai.com";
const clientId = "oaiapp_ultra_eval";
const bearer = "test-access-token";
const planScope = "chatgpt.tokens.use.direct";
const authorizationCode = "test-authorization-code";
const refreshToken = "test-refresh-token";
const rotatedBearer = "test-rotated-access-token";
const rotatedRefreshToken = "test-rotated-refresh-token";
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "test-key", alg: "RS256", use: "sig" };

function parameter(url: URL, key: string): string {
  const value = url.searchParams.get(key);
  if (value === null) throw new Error(`Missing test parameter ${key}`);
  return value;
}

async function startSignIn(): Promise<{ result: Promise<string>; authorization: URL }> {
  const authorization = Promise.withResolvers<URL>();
  const result = signInWithChatGPT({ onAuthorizationUrl: (url) => authorization.resolve(url) });
  void result.then(
    () => authorization.reject(new Error("Expected browser authorization")),
    authorization.reject,
  );
  return { result, authorization: await authorization.promise };
}

function serveAuthorization({
  authorization,
  subject = "test-account",
  nonce = parameter(authorization, "nonce"),
  scope = planScope,
  signatureIsValid = true,
  earliestRefreshAt,
}: {
  authorization: URL;
  subject?: string;
  nonce?: string;
  scope?: string;
  signatureIsValid?: boolean;
  earliestRefreshAt?: string | number;
}): URLSearchParams[] {
  const idToken = makeIdToken({ nonce, subject, signatureIsValid });
  const tokenRequests: URLSearchParams[] = [];
  server.use(
    http.get(issuer + "/.well-known/jwks.json", () => HttpResponse.json({ keys: [jwk] })),
    http.post(issuer + "/api/accounts/oauth/token", async ({ request }) => {
      const form = new URLSearchParams(await request.text());
      tokenRequests.push(form);
      const verifier = form.get("code_verifier");
      if (verifier === null) throw new Error("Missing PKCE verifier");
      expect(Object.fromEntries(form)).toEqual({
        grant_type: "authorization_code",
        client_id: clientId,
        code: authorizationCode,
        code_verifier: verifier,
        redirect_uri: parameter(authorization, "redirect_uri"),
        resource: "https://api.openai.com/v1",
      });
      expect(createHash("sha256").update(verifier).digest("base64url")).toBe(
        parameter(authorization, "code_challenge"),
      );
      return HttpResponse.json({
        access_token: bearer,
        refresh_token: refreshToken,
        id_token: idToken,
        token_type: "Bearer",
        expires_in: 3600,
        earliest_refresh_at: earliestRefreshAt,
        scope,
      });
    }),
  );
  return tokenRequests;
}

function makeIdToken({
  nonce,
  subject = "test-account",
  signatureIsValid = true,
  accessToken = bearer,
}: {
  nonce?: string;
  subject?: string;
  signatureIsValid?: boolean;
  accessToken?: string;
} = {}): string {
  const now = Math.floor(Date.now() / 1_000);
  const header = Buffer.from(JSON.stringify({ alg: jwk.alg, kid: jwk.kid })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      iss: issuer,
      aud: [clientId],
      iat: now,
      exp: now + 3600,
      nonce,
      sub: subject,
      at_hash: createHash("sha256")
        .update(accessToken)
        .digest()
        .subarray(0, 16)
        .toString("base64url"),
    }),
  ).toString("base64url");
  const signed = header + "." + payload;
  const data = Buffer.from(signatureIsValid ? signed : signed + "wrong");
  return signed + "." + sign("RSA-SHA256", data, privateKey).toString("base64url");
}

function serveRefresh(
  reply: () => Response | Promise<Response>,
  options: { expectedToken?: string; keyReply?: () => Response } = {},
): URLSearchParams[] {
  const { expectedToken = refreshToken, keyReply = () => HttpResponse.json({ keys: [jwk] }) } =
    options;
  const tokenRequests: URLSearchParams[] = [];
  server.use(
    http.get(issuer + "/.well-known/jwks.json", () => keyReply()),
    http.post(issuer + "/api/accounts/oauth/token", async ({ request }) => {
      const form = new URLSearchParams(await request.text());
      tokenRequests.push(form);
      expect(Object.fromEntries(form)).toEqual({
        grant_type: "refresh_token",
        client_id: clientId,
        refresh_token: expectedToken,
        resource: "https://api.openai.com/v1",
      });
      return await reply();
    }),
  );
  return tokenRequests;
}

function rotation(
  overrides: {
    access_token?: string;
    refresh_token?: string;
    id_token?: string;
    scope?: string;
  } = {},
): Response {
  return Response.json({
    access_token: rotatedBearer,
    refresh_token: rotatedRefreshToken,
    token_type: "Bearer",
    expires_in: 3600,
    ...overrides,
  });
}

function sessionLockStatus(path: string): "busy" | "available" {
  const lock = new DatabaseSync(path, { timeout: 0 });
  try {
    lock.exec("BEGIN IMMEDIATE");
    lock.exec("ROLLBACK");
    return "available";
  } catch (error) {
    if (error instanceof Error && "errcode" in error && error.errcode === 5) return "busy";
    throw error;
  } finally {
    lock.close();
  }
}

async function callback(
  authorization: URL,
  params: Record<string, string> = {},
): Promise<Response> {
  const url = new URL(parameter(authorization, "redirect_uri"));
  url.search = new URLSearchParams({
    state: parameter(authorization, "state"),
    code: authorizationCode,
    ...params,
  }).toString();
  return await loopbackFetch(url);
}

beforeAll(() => {
  server.listen({ onUnhandledFrame: "error" });
});

afterEach(() => {
  server.resetHandlers();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

afterAll(() => {
  server.close();
});

it("registers Ultra Planning and resumes the saved session without another exchange", async () => {
  await using directory = await createTempDirectory();
  vi.stubEnv("XDG_CONFIG_HOME", directory.path);
  const first = await startSignIn();
  const firstRequests = serveAuthorization(first);
  expect((await callback(first.authorization, { state: "wrong" })).status).toBe(400);
  expect(firstRequests).toHaveLength(0);
  const response = await callback(first.authorization, { client_id: clientId });
  expect(await response.text()).toBe("Return to Ultra Planning to finish sign-in.");
  await expect(first.result).resolves.toBe(bearer);
  expect(firstRequests).toHaveLength(1);

  expect(first.authorization.origin).toBe(issuer);
  expect(first.authorization.pathname).toBe("/api/accounts/authorize");
  expect(parameter(first.authorization, "scope").split(" ")).toEqual([
    "openid",
    "profile",
    "email",
    "offline_access",
    "resource.invoke",
    planScope,
  ]);
  expect(parameter(first.authorization, "client_id")).toBe("dynamic_agent_client");
  expect(parameter(first.authorization, "agent_name_hint")).toBe("Ultra Planning");
  expect(parameter(first.authorization, "code_challenge_method")).toBe("S256");
  const hostId = parameter(first.authorization, "ext_agent_host_id");
  expect(hostId).toMatch(/^urn:uuid:/);
  expect(parameter(first.authorization, "redirect_uri")).toMatch(
    /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/,
  );

  const storage = join(directory.path, "ultra-planning", "siwc");
  const registrationPath = join(storage, "registration.json");
  const registration = await readFile(registrationPath, "utf8");
  const sessionPath = join(storage, "session.json");
  expect((await stat(storage)).mode & 0o777).toBe(0o700);
  expect((await stat(registrationPath)).mode & 0o777).toBe(0o600);
  expect((await stat(sessionPath)).mode & 0o777).toBe(0o600);
  expect(JSON.parse(await readFile(sessionPath, "utf8"))).toMatchObject({
    accessToken: bearer,
    refreshToken,
  });
  expect(JSON.parse(registration)).toEqual({
    clientId,
    accountFingerprint: createHash("sha256").update("test-account").digest("hex"),
  });

  const previousRequestCount = firstRequests.length;
  await expect(signInWithChatGPT()).resolves.toBe(bearer);
  expect(firstRequests).toHaveLength(previousRequestCount);

  // An existing registration without a session must still work.
  await unlink(sessionPath);
  const returning = await startSignIn();
  const returningRequests = serveAuthorization(returning);
  await (await callback(returning.authorization)).text();
  await expect(returning.result).resolves.toBe(bearer);
  expect(returningRequests).toHaveLength(1);
  expect(parameter(returning.authorization, "client_id")).toBe(clientId);
  expect(parameter(returning.authorization, "ext_agent_host_id")).toBe(hostId);
  expect(parameter(returning.authorization, "state")).not.toBe(
    parameter(first.authorization, "state"),
  );
  expect(returning.authorization.searchParams.has("agent_name_hint")).toBe(false);

  await unlink(sessionPath);
  const changed = await startSignIn();
  const changedRequests = serveAuthorization({ ...changed, subject: "different-test-account" });
  await (await callback(changed.authorization)).text();
  await expect(changed.result).rejects.toThrow(
    "does not match the selected Ultra Planning registration",
  );
  expect(changedRequests).toHaveLength(1);
  expect(await readFile(registrationPath, "utf8")).toBe(registration);

  const switched = await startSignIn();
  const switchedRequests = serveAuthorization(switched);
  const responseFromSwitchedClient = await callback(switched.authorization, {
    client_id: "oaiapp_different_client",
  });
  expect(responseFromSwitchedClient.status).toBe(400);
  await expect(switched.result).rejects.toThrow("returned a different client ID");
  expect(switchedRequests).toHaveLength(0);
});

it.each([
  { scope: planScope + ".extra", error: "did not grant chatgpt.tokens.use.direct" },
  { nonce: "another-attempt", error: "claims did not match" },
  { signatureIsValid: false, error: "signature is invalid" },
])("rejects sign-in if the token response $error", async ({ error, ...overrides }) => {
  await using directory = await createTempDirectory();
  vi.stubEnv("XDG_CONFIG_HOME", directory.path);
  const attempt = await startSignIn();
  serveAuthorization({ authorization: attempt.authorization, ...overrides });
  await (await callback(attempt.authorization, { client_id: clientId, scope: planScope })).text();
  await expect(attempt.result).rejects.toThrow(error);
  expect(await readdir(join(directory.path, "ultra-planning", "siwc"))).toEqual([
    "host-id",
    "session-lock.db",
  ]);
});

it("stops without exchanging a code when the operator declines authorization", async () => {
  await using directory = await createTempDirectory();
  vi.stubEnv("XDG_CONFIG_HOME", directory.path);
  const attempt = await startSignIn();
  const requests = serveAuthorization(attempt);
  const response = await callback(attempt.authorization, { error: "access_denied" });
  expect(response.status).toBe(400);
  await expect(attempt.result).rejects.toThrow("ChatGPT authorization was declined");
  expect(requests).toHaveLength(0);
});

async function establishSession(earliestRefreshAt?: number): Promise<void> {
  vi.useFakeTimers({ toFake: ["Date"] });
  const attempt = await startSignIn();
  serveAuthorization({
    ...attempt,
    ...(earliestRefreshAt === undefined ? {} : { earliestRefreshAt }),
  });
  await (await callback(attempt.authorization, { client_id: clientId })).text();
  await expect(attempt.result).resolves.toBe(bearer);
}

it("rotates once for concurrent runs and uses the replacement for the next refresh", async () => {
  await using directory = await createTempDirectory();
  vi.stubEnv("XDG_CONFIG_HOME", directory.path);
  await establishSession();
  vi.setSystemTime(Date.now() + 3_550_000);
  const started = Promise.withResolvers<void>();
  const response = Promise.withResolvers<Response>();
  const refreshRequests = serveRefresh(async () => {
    started.resolve();
    return await response.promise;
  });
  const first = signInWithChatGPT();
  await started.promise;
  const second = signInWithChatGPT();
  const lockPath = join(directory.path, "ultra-planning", "siwc", "session-lock.db");
  try {
    expect(sessionLockStatus(lockPath)).toBe("busy");
    expect(refreshRequests).toHaveLength(1);
  } finally {
    response.resolve(rotation());
  }
  await expect(Promise.all([first, second])).resolves.toEqual([rotatedBearer, rotatedBearer]);
  expect(refreshRequests).toHaveLength(1);
  expect(sessionLockStatus(lockPath)).toBe("available");

  vi.setSystemTime(Date.now() + 3_601_000);
  const nextBearer = "test-next-access-token";
  const nextRequests = serveRefresh(
    () =>
      rotation({
        access_token: nextBearer,
        refresh_token: "test-next-refresh-token",
        id_token: makeIdToken({ accessToken: nextBearer }),
        scope: planScope,
      }),
    { expectedToken: rotatedRefreshToken },
  );
  await expect(signInWithChatGPT()).resolves.toBe(nextBearer);
  expect(nextRequests).toHaveLength(1);
});

it("honors OpenAI's earliest refresh time even inside the refresh window", async () => {
  await using directory = await createTempDirectory();
  vi.stubEnv("XDG_CONFIG_HOME", directory.path);
  await establishSession(Math.floor((Date.now() + 3_590_000) / 1_000));
  vi.setSystemTime(Date.now() + 3_550_000);
  const refreshRequests = serveRefresh(() => rotation());
  await expect(signInWithChatGPT()).resolves.toBe(bearer);
  expect(refreshRequests).toHaveLength(0);
  vi.setSystemTime(Date.now() + 40_000);
  await expect(signInWithChatGPT()).resolves.toBe(rotatedBearer);
  expect(refreshRequests).toHaveLength(1);
});

it("reconnects on a terminal refresh error using the saved client and account", async () => {
  await using directory = await createTempDirectory();
  vi.stubEnv("XDG_CONFIG_HOME", directory.path);
  await establishSession();
  vi.setSystemTime(Date.now() + 3_601_000);
  const refreshRequests = serveRefresh(() =>
    Response.json({ error: { code: "refresh_token_invalidated" } }, { status: 400 }),
  );
  const attempt = await startSignIn();
  expect(refreshRequests).toHaveLength(1);
  expect(parameter(attempt.authorization, "client_id")).toBe(clientId);
  const sessionPath = join(directory.path, "ultra-planning", "siwc", "session.json");
  await expect(stat(sessionPath)).rejects.toMatchObject({ code: "ENOENT" });
  const authorizationRequests = serveAuthorization(attempt);
  await (await callback(attempt.authorization)).text();
  await expect(attempt.result).resolves.toBe(bearer);
  expect(authorizationRequests).toHaveLength(1);
});

it.each([
  { status: 503, error: "invalid_grant" },
  { status: 400, error: "invalid_client" },
])(
  "preserves the session on a nonterminal refresh response ($status)",
  async ({ status, error }) => {
    await using directory = await createTempDirectory();
    vi.stubEnv("XDG_CONFIG_HOME", directory.path);
    await establishSession();
    vi.setSystemTime(Date.now() + 3_601_000);
    const failingRequests = serveRefresh(() => Response.json({ error }, { status }));
    await expect(signInWithChatGPT()).rejects.toThrow(`token refresh failed (HTTP ${status})`);
    expect(failingRequests).toHaveLength(1);
    const retryRequests = serveRefresh(() => rotation());
    await expect(signInWithChatGPT()).resolves.toBe(rotatedBearer);
    expect(retryRequests).toHaveLength(1);
  },
);

it("recovers a rotation when OpenAI's signing keys are temporarily unavailable", async () => {
  await using directory = await createTempDirectory();
  vi.stubEnv("XDG_CONFIG_HOME", directory.path);
  await establishSession();
  vi.setSystemTime(Date.now() + 3_601_000);
  const refreshRequests = serveRefresh(
    () => rotation({ id_token: makeIdToken({ accessToken: rotatedBearer }) }),
    { keyReply: () => new Response(null, { status: 503 }) },
  );
  await expect(signInWithChatGPT()).rejects.toThrow("ID token key lookup failed");
  expect(refreshRequests).toHaveLength(1);
  const retryRequests = serveRefresh(() => rotation());
  await expect(signInWithChatGPT()).resolves.toBe(rotatedBearer);
  expect(retryRequests).toHaveLength(0);
});

it.each([
  {
    subject: "wrong-account",
    scope: planScope,
    failure: "refreshed ChatGPT account does not match",
  },
  { subject: "test-account", scope: "openid", failure: "did not grant chatgpt.tokens.use.direct" },
])("rejects rotated credentials when OpenAI $failure", async ({ subject, scope, failure }) => {
  await using directory = await createTempDirectory();
  vi.stubEnv("XDG_CONFIG_HOME", directory.path);
  await establishSession();
  vi.setSystemTime(Date.now() + 3_601_000);
  const refreshRequests = serveRefresh(() =>
    rotation({ id_token: makeIdToken({ accessToken: rotatedBearer, subject }), scope }),
  );
  await expect(signInWithChatGPT()).rejects.toThrow(failure);
  await expect(signInWithChatGPT()).rejects.toThrow(failure);
  expect(refreshRequests).toHaveLength(1);
});

it.skipIf(process.getuid === undefined)("rejects a session readable by another user", async () => {
  await using directory = await createTempDirectory();
  vi.stubEnv("XDG_CONFIG_HOME", directory.path);
  await establishSession();
  await chmod(join(directory.path, "ultra-planning", "siwc", "session.json"), 0o644);
  await expect(signInWithChatGPT()).rejects.toThrow("session file must be owner-only");
});
