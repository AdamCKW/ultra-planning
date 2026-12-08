import { createHash, createPublicKey, randomBytes, randomUUID, verify } from "node:crypto";
import { once } from "node:events";
import { link, lstat, mkdir, open, readFile, rename, rm, unlink } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";

import { z } from "zod";

const ISSUER = "https://auth.openai.com";
const AUTHORIZE_ENDPOINT = ISSUER + "/api/accounts/authorize";
const TOKEN_ENDPOINT = ISSUER + "/api/accounts/oauth/token";
const JWKS_ENDPOINT = ISSUER + "/.well-known/jwks.json";
const RESOURCE = "https://api.openai.com/v1";
const PLAN_SCOPE = "chatgpt.tokens.use.direct";
const SCOPES = "openid profile email offline_access resource.invoke " + PLAN_SCOPE;
const DYNAMIC_CLIENT = "dynamic_agent_client";
const LOOPBACK = "127.0.0.1";
const CALLBACK_PATH = "/auth/callback";
const CALLBACK_TIMEOUT_MS = 5 * 60_000;
const HTTP_TIMEOUT_MS = 20_000;
const REFRESH_WINDOW_MS = 60_000;
const LOCK_TIMEOUT_MS = CALLBACK_TIMEOUT_MS + 4 * HTTP_TIMEOUT_MS;
const terminalRefreshErrors = new Set([
  "invalid_grant",
  "invalid_refresh_token",
  "token_expired",
  "refresh_token_expired",
  "refresh_token_invalidated",
  "refresh_token_reused",
]);

const issuedClientId = z
  .string()
  .regex(/^[\w.-]+$/)
  .refine((id) => id !== DYNAMIC_CLIENT);
const registrationSchema = z.object({
  clientId: issuedClientId,
  accountFingerprint: z.string().regex(/^[\da-f]{64}$/),
});
const accessTokenSchema = z.string().regex(/^[\w.~+/-]+=*$/);
const refreshTokenSchema = z.string().min(1);
const timestampSchema = z.number().int().nonnegative();
const refreshResponseSchema = z.object({
  access_token: accessTokenSchema,
  refresh_token: refreshTokenSchema,
  id_token: z.string().min(1).optional(),
  token_type: z.string().refine((type) => type.toLowerCase() === "bearer"),
  expires_in: z
    .number()
    .int()
    .positive()
    .max(Math.floor(Number.MAX_SAFE_INTEGER / 2_000)),
  earliest_refresh_at: z.union([z.string(), z.number()]).optional(),
  scope: z.string().optional(),
});
const tokenSchema = refreshResponseSchema.extend({ id_token: z.string().min(1) });
const oauthErrorDetailSchema = z.object({ code: z.string() });
const oauthErrorSchema = z.object({
  error: z.union([z.string(), oauthErrorDetailSchema]),
});
const storedTokensSchema = registrationSchema.extend({
  hostId: z.string(),
  nonce: z.string().min(1),
  accessToken: accessTokenSchema,
  refreshToken: refreshTokenSchema,
  idToken: z.string().min(1),
  expiresAt: timestampSchema,
  earliestRefreshAt: timestampSchema,
  scope: z.string(),
});
const sessionSchema = z.discriminatedUnion("status", [
  storedTokensSchema.extend({ status: z.literal("ready") }),
  storedTokensSchema.extend({ status: z.literal("pending"), receivedAt: timestampSchema }),
]);
const idHeaderSchema = z.object({
  alg: z.literal("RS256"),
  kid: z.string().min(1),
  crit: z.undefined().optional(),
});
const keyIdSchema = z.looseObject({ kid: z.string() });
const keySetSchema = z.object({ keys: z.array(keyIdSchema) });
const signingKeySchema = z.object({
  kty: z.literal("RSA"),
  alg: z.literal("RS256"),
  use: z.literal("sig"),
  n: z.string(),
  e: z.string(),
});
const audiences = z.tuple([z.string()]);
const idClaimsSchema = z.object({
  iss: z.literal(ISSUER),
  aud: z.union([z.string(), audiences]),
  azp: z.string().optional(),
  exp: z.number(),
  iat: z.number(),
  nbf: z.number().optional(),
  nonce: z.string().optional(),
  sub: z.string().min(1),
  at_hash: z.string().optional(),
});

type Registration = z.infer<typeof registrationSchema>;
type Authorization = { code: string; clientId: string; redirectUri: string };
type SignInOptions = { onAuthorizationUrl?: (url: URL) => void };
type Session = z.infer<typeof sessionSchema>;
type PendingSession = Extract<Session, { status: "pending" }>;
class RefreshRejected extends Error {}

async function readOptional(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

async function writeProtected(
  path: string,
  contents: string,
  publish: "once" | "replace",
): Promise<void> {
  const temporaryPath = path + "." + randomUUID();
  const temporary = await open(temporaryPath, "wx", 0o600);
  try {
    {
      await using file = temporary;
      await file.writeFile(contents);
      await file.sync();
    }
    if (publish === "once") await link(temporaryPath, path);
    else await rename(temporaryPath, path);
  } catch (error) {
    if (
      publish !== "once" ||
      !(error instanceof Error && "code" in error && error.code === "EEXIST")
    )
      throw error;
  } finally {
    await rm(temporaryPath, { force: true });
  }
}

async function withSessionLock<T>(directory: string, useSession: () => Promise<T>): Promise<T> {
  // A SQLite write transaction provides a process lock that the OS releases on exit.
  // The database contains no credentials and must keep the same inode between runs.
  const lock = new DatabaseSync(join(directory, "session-lock.db"), { timeout: 0 });
  const deadline = performance.now() + LOCK_TIMEOUT_MS;
  try {
    for (;;) {
      try {
        lock.exec("BEGIN IMMEDIATE");
        break;
      } catch (error) {
        if (!(error instanceof Error && "errcode" in error && error.errcode === 5)) throw error;
        if (performance.now() >= deadline) {
          throw new Error("Another Ultra Planning run is still updating the ChatGPT session.");
        }
        await delay(75);
      }
    }
    return await useSession();
  } finally {
    lock.close();
  }
}

function parseRegistration(contents: string | undefined): Registration | undefined {
  if (contents === undefined) return undefined;
  try {
    return registrationSchema.parse(JSON.parse(contents));
  } catch {
    throw new Error("The local Ultra Planning ChatGPT registration is invalid.");
  }
}

async function receiveAuthorization({
  hostId,
  registration,
  state,
  nonce,
  codeChallenge,
  onAuthorizationUrl,
}: {
  hostId: string;
  registration: Registration | undefined;
  state: string;
  nonce: string;
  codeChallenge: string;
  onAuthorizationUrl: SignInOptions["onAuthorizationUrl"];
}): Promise<Authorization> {
  const callback = Promise.withResolvers<Omit<Authorization, "redirectUri">>();
  let received = false;
  const server = createServer((request, response) => {
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Connection", "close");

    const [path, query] = (request.url ?? "").split("?", 2);
    if (request.method !== "GET" || path !== CALLBACK_PATH) {
      response.writeHead(404).end("Page not found.");
      return;
    }
    const params = new URLSearchParams(query);
    const states = params.getAll("state");
    if (received || states.length !== 1 || states[0] !== state) {
      response.writeHead(400).end("Invalid sign-in callback.");
      return;
    }

    received = true;
    const codes = params.getAll("code");
    const [code] = codes;
    const clientIds = params.getAll("client_id");
    const [returnedClientId] = clientIds;
    const clientId = issuedClientId.safeParse(registration?.clientId ?? returnedClientId);
    let failure = "ChatGPT returned an incomplete authorization callback.";
    if (params.has("error")) {
      failure =
        params.get("error") === "access_denied"
          ? "ChatGPT authorization was declined."
          : "ChatGPT authorization failed.";
    } else if (
      registration !== undefined &&
      clientIds.length > 0 &&
      returnedClientId !== registration.clientId
    ) {
      failure = "ChatGPT returned a different client ID for the selected registration.";
    } else if (
      code !== undefined &&
      code !== "" &&
      codes.length === 1 &&
      clientIds.length <= 1 &&
      clientId.success
    ) {
      response.end("Return to Ultra Planning to finish sign-in.");
      callback.resolve({ code, clientId: clientId.data });
      return;
    }

    response.writeHead(400).end("Sign-in failed. Return to Ultra Planning.");
    callback.reject(new Error(failure));
  });

  server.listen(0, LOOPBACK);
  await once(server, "listening");
  server.on("error", () => callback.reject(new Error("The ChatGPT callback listener failed.")));
  const timer = setTimeout(
    () => callback.reject(new Error("ChatGPT sign-in timed out after five minutes.")),
    CALLBACK_TIMEOUT_MS,
  );
  try {
    const address = server.address();
    if (address === null || typeof address === "string")
      throw new Error("No loopback callback address.");
    const redirectUri = `http://${LOOPBACK}:${address.port}${CALLBACK_PATH}`;
    const authorizationUrl = new URL(AUTHORIZE_ENDPOINT);
    authorizationUrl.search = new URLSearchParams({
      client_id: registration?.clientId ?? DYNAMIC_CLIENT,
      ext_agent_host_id: hostId,
      response_type: "code",
      redirect_uri: redirectUri,
      scope: SCOPES,
      resource: RESOURCE,
      state,
      nonce,
      code_challenge_method: "S256",
      code_challenge: codeChallenge,
    }).toString();
    if (registration === undefined)
      authorizationUrl.searchParams.set("agent_name_hint", "Ultra Planning");
    onAuthorizationUrl?.(authorizationUrl);
    process.stderr.write(
      `Continue with ChatGPT by opening this URL in your browser.\n${authorizationUrl.toString()}\n`,
    );
    return { ...(await callback.promise), redirectUri };
  } finally {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections();
  }
}

async function openAiJson<T>(
  url: string,
  operation: string,
  schema: z.ZodType<T>,
  options?: RequestInit,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...options,
      redirect: "error",
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
  } catch {
    throw new Error(`Could not reach OpenAI for ${operation}.`);
  }
  if (!response.ok) {
    if (operation === "token refresh" && [400, 401, 403].includes(response.status)) {
      const parsed = oauthErrorSchema.safeParse(await response.json().catch(() => undefined));
      if (parsed.success) {
        const { error } = parsed.data;
        if (terminalRefreshErrors.has(typeof error === "string" ? error : error.code)) {
          throw new RefreshRejected();
        }
      }
    } else {
      await response.body?.cancel();
    }
    throw new Error(`OpenAI ${operation} failed (HTTP ${response.status}).`);
  }
  try {
    return schema.parse(await response.json());
  } catch {
    throw new Error(`OpenAI returned an invalid response for ${operation}.`);
  }
}

function parseJwtObject<T>(encoded: string, schema: z.ZodType<T>, errorMessage: string): T {
  try {
    return schema.parse(JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")));
  } catch {
    throw new Error(errorMessage);
  }
}

async function verifyIdentity({
  idToken,
  accessToken,
  clientId,
  nonce,
  refreshReceivedAt,
}: {
  idToken: string;
  accessToken: string;
  clientId: string;
  nonce: string;
  refreshReceivedAt?: number;
}): Promise<string> {
  const [header, payload, signature] = idToken.split(".");
  if (
    header === undefined ||
    payload === undefined ||
    signature === undefined ||
    !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(idToken)
  ) {
    throw new Error("ChatGPT returned a malformed ID token.");
  }
  // RS256 is the issuer's advertised ID-token algorithm. Only use keys from its published JWKS.
  const { kid } = parseJwtObject(
    header,
    idHeaderSchema,
    "ChatGPT returned an unsupported ID token header.",
  );
  const { keys } = await openAiJson(JWKS_ENDPOINT, "ID token key lookup", keySetSchema);
  const key = signingKeySchema.safeParse(keys.find((candidate) => candidate.kid === kid));
  if (!key.success) {
    throw new Error("The ChatGPT ID token signing key was not found.");
  }
  const { n, e } = key.data;
  let validSignature = false;
  try {
    validSignature = verify(
      "RSA-SHA256",
      Buffer.from(header + "." + payload, "ascii"),
      createPublicKey({ key: { kty: "RSA", n, e }, format: "jwk" }),
      Buffer.from(signature, "base64url"),
    );
  } catch {
    throw new Error("The ChatGPT ID token signature is invalid.");
  }
  if (!validSignature) throw new Error("The ChatGPT ID token signature is invalid.");

  const {
    aud,
    azp,
    exp,
    iat,
    nbf,
    nonce: actualNonce,
    sub,
    at_hash: accessTokenHash,
  } = parseJwtObject(
    payload,
    idClaimsSchema,
    "The ChatGPT ID token claims did not match this sign-in.",
  );
  const now = Math.floor((refreshReceivedAt ?? Date.now()) / 1_000);
  const audience = typeof aud === "string" ? aud : aud[0];
  if (
    audience !== clientId ||
    (azp !== undefined && azp !== clientId) ||
    exp <= now - 5 ||
    iat > now + 5 ||
    (nbf !== undefined && nbf > now + 5) ||
    ((refreshReceivedAt === undefined || actualNonce !== undefined) && actualNonce !== nonce)
  ) {
    throw new Error("The ChatGPT ID token claims did not match this sign-in.");
  }
  if (
    accessTokenHash !== undefined &&
    accessTokenHash !==
      createHash("sha256").update(accessToken).digest().subarray(0, 16).toString("base64url")
  ) {
    throw new Error("The ChatGPT access token did not match the verified ID token.");
  }
  return createHash("sha256").update(sub).digest("hex");
}

function requirePlanScope(scope: string | undefined): asserts scope is string {
  if (scope === undefined || !scope.split(/\s+/).includes(PLAN_SCOPE)) {
    throw new Error("ChatGPT did not grant chatgpt.tokens.use.direct to Ultra Planning.");
  }
}

function tokenTiming(
  tokens: z.infer<typeof refreshResponseSchema>,
  requestedAt: number,
): { expiresAt: number; earliestRefreshAt: number } {
  const earliest = tokens.earliest_refresh_at;
  const earliestMs = typeof earliest === "number" ? earliest * 1_000 : Date.parse(earliest ?? "");
  const parsedEarliest = timestampSchema.safeParse(earliestMs);
  return {
    expiresAt: requestedAt + tokens.expires_in * 1_000,
    earliestRefreshAt: parsedEarliest.success ? parsedEarliest.data : 0,
  };
}

async function saveSession(path: string, session: Session): Promise<void> {
  await writeProtected(path, JSON.stringify(session) + "\n", "replace");
}

async function readSession(path: string): Promise<Session | undefined> {
  let file;
  try {
    file = await lstat(path);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
  if (
    !file.isFile() ||
    (process.getuid !== undefined && (file.uid !== process.getuid() || (file.mode & 0o077) !== 0))
  ) {
    throw new Error("The local Ultra Planning ChatGPT session file must be owner-only.");
  }
  const contents = await readFile(path, "utf8");
  try {
    return sessionSchema.parse(JSON.parse(contents));
  } catch {
    throw new Error("The local Ultra Planning ChatGPT session is invalid.");
  }
}

async function verifyRotation(path: string, pending: PendingSession): Promise<Session> {
  const { receivedAt, ...tokens } = pending;
  const fingerprint = await verifyIdentity({ ...tokens, refreshReceivedAt: receivedAt });
  if (fingerprint !== tokens.accountFingerprint) {
    throw new Error(
      "The refreshed ChatGPT account does not match the Ultra Planning registration.",
    );
  }
  const ready = { ...tokens, status: "ready" } satisfies Session;
  await saveSession(path, ready);
  return ready;
}

async function refreshSession(path: string, session: Session): Promise<string | undefined> {
  const requestedAt = Date.now();
  if (
    session.expiresAt > requestedAt &&
    (session.expiresAt > requestedAt + REFRESH_WINDOW_MS || session.earliestRefreshAt > requestedAt)
  )
    return session.accessToken;
  if (session.earliestRefreshAt > requestedAt) {
    throw new Error("The ChatGPT session cannot refresh yet. Try again shortly.");
  }

  let tokens: z.infer<typeof refreshResponseSchema>;
  try {
    tokens = await openAiJson(TOKEN_ENDPOINT, "token refresh", refreshResponseSchema, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: session.clientId,
        refresh_token: session.refreshToken,
        resource: RESOURCE,
      }),
    });
  } catch (error) {
    if (!(error instanceof RefreshRejected)) throw error;
    await unlink(path);
    return undefined;
  }
  const rotated = {
    ...session,
    ...tokenTiming(tokens, requestedAt),
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    scope: tokens.scope ?? session.scope,
  };
  if (tokens.id_token === undefined) {
    await saveSession(path, { ...rotated, status: "ready" });
  } else {
    // Keep the replacement while the signing keys are unavailable. A pending token is never used.
    const pending = {
      ...rotated,
      status: "pending",
      idToken: tokens.id_token,
      receivedAt: Date.now(),
    } satisfies PendingSession;
    await saveSession(path, pending);
    await verifyRotation(path, pending);
  }
  requirePlanScope(rotated.scope);
  if (rotated.expiresAt <= Date.now()) {
    throw new Error("The ChatGPT access token expired during refresh. Try the run again.");
  }
  return rotated.accessToken;
}

async function authorizeSession({
  hostId,
  registration,
  registrationPath,
  sessionPath,
  onAuthorizationUrl,
}: {
  hostId: string;
  registration: Registration | undefined;
  registrationPath: string;
  sessionPath: string;
  onAuthorizationUrl: SignInOptions["onAuthorizationUrl"];
}): Promise<string> {
  const state = randomBytes(32).toString("base64url");
  const nonce = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const { code, clientId, redirectUri } = await receiveAuthorization({
    hostId,
    registration,
    state,
    nonce,
    codeChallenge: createHash("sha256").update(verifier).digest("base64url"),
    onAuthorizationUrl,
  });
  const requestedAt = Date.now();
  const tokens = await openAiJson(TOKEN_ENDPOINT, "token exchange", tokenSchema, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: clientId,
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
      resource: RESOURCE,
    }),
  });
  const { access_token: accessToken, id_token: idToken, scope } = tokens;
  requirePlanScope(scope);
  const accountFingerprint = await verifyIdentity({ idToken, accessToken, clientId, nonce });
  if (registration !== undefined) {
    if (accountFingerprint !== registration.accountFingerprint) {
      throw new Error(
        "The signed-in ChatGPT account does not match the selected Ultra Planning registration.",
      );
    }
  } else {
    await writeProtected(
      registrationPath,
      JSON.stringify({ clientId, accountFingerprint }) + "\n",
      "once",
    );
    const saved = parseRegistration(await readOptional(registrationPath));
    if (saved?.clientId !== clientId || saved.accountFingerprint !== accountFingerprint) {
      throw new Error("Another Ultra Planning run saved a different ChatGPT registration.");
    }
  }
  const timing = tokenTiming(tokens, requestedAt);
  await saveSession(sessionPath, {
    status: "ready",
    hostId,
    clientId,
    accountFingerprint,
    nonce,
    idToken,
    accessToken,
    refreshToken: tokens.refresh_token,
    scope,
    ...timing,
  });
  if (timing.expiresAt <= Date.now()) {
    throw new Error("The ChatGPT access token expired during sign-in. Try the run again.");
  }
  return accessToken;
}

/** Resume the local ChatGPT plan session or authorize it after the operator has opted in. */
export async function signInWithChatGPT(options: SignInOptions = {}): Promise<string> {
  const xdgConfigHome = process.env["XDG_CONFIG_HOME"];
  const configHome =
    xdgConfigHome !== undefined && isAbsolute(xdgConfigHome)
      ? xdgConfigHome
      : join(homedir(), ".config");
  const directory = join(configHome, "ultra-planning", "siwc");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const storage = await lstat(directory);
  if (
    !storage.isDirectory() ||
    (process.getuid !== undefined &&
      (storage.uid !== process.getuid() || (storage.mode & 0o077) !== 0))
  ) {
    throw new Error("The local Ultra Planning ChatGPT configuration directory must be owner-only.");
  }

  return await withSessionLock(directory, async () => {
    const hostPath = join(directory, "host-id");
    const registrationPath = join(directory, "registration.json");
    const sessionPath = join(directory, "session.json");
    const registration = parseRegistration(await readOptional(registrationPath));
    const session = await readSession(sessionPath);
    const savedHost = await readOptional(hostPath);
    if (savedHost === undefined && registration === undefined && session === undefined) {
      await writeProtected(hostPath, "urn:uuid:" + randomUUID() + "\n", "once");
    }
    const hostId = (savedHost ?? (await readOptional(hostPath)))?.trim();
    if (
      hostId === undefined ||
      !/^urn:uuid:[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(hostId)
    ) {
      throw new Error("The local Ultra Planning ChatGPT host ID is invalid.");
    }
    if (session !== undefined) {
      if (
        session.hostId !== hostId ||
        session.clientId !== registration?.clientId ||
        session.accountFingerprint !== registration.accountFingerprint
      ) {
        throw new Error(
          "The local ChatGPT session does not match the Ultra Planning registration.",
        );
      }
      const ready =
        session.status === "pending" ? await verifyRotation(sessionPath, session) : session;
      requirePlanScope(ready.scope);
      const accessToken = await refreshSession(sessionPath, ready);
      if (accessToken !== undefined) return accessToken;
    }
    return await authorizeSession({
      hostId,
      registration,
      registrationPath,
      sessionPath,
      onAuthorizationUrl: options.onAuthorizationUrl,
    });
  });
}
