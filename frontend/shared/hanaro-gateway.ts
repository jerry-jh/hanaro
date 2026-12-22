/** Server-side, fixed-origin backend relay. Never imported by a client component. */
export type GatewayConfig = {
  baseUrl: string;
  buildingId: string;
  localToken?: string;
  fixtureWrites?: boolean;
  institution?: boolean;
  demoTokens?: Readonly<Record<string, string>>;
};
const cookieName = "hanaro_access";
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const bearer = /^[A-Za-z0-9._~+\/-]{1,4096}={0,2}$/;
const demoRoles = /^(representative|platform|bank[A-H]|owner[1-8]|district|operator|centralBank|vendor)$/;
const readOnlyRoles = new Set(["bankB", "bankC", "bankF", "bankG", "centralBank", "vendor"]);
const unitRoles = new Map([["102", "owner1"], ["103", "owner2"], ["104", "owner3"]]);
const demoActions = new Set([
  "propose_policy", "record_agreement", "submit_settlement", "convert_settlement",
  "request_payment", "confirm_service", "approve_payment", "execute_payment", "advance_clock", "close_proposal",
  "approve_claim", "hold_claim", "reject_claim", "fund_budget_approve", "fund_budget",
  "return_expired", "return_budget_expired", "issue_claim", "submit_record", "apply_for_support", "enroll",
]);
const loopback = (host: string) => ["localhost", "127.0.0.1", "[::1]"].includes(host);
const error = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store" } });
const readOnly = () => error(403, "READ_ONLY_MODE", "현재 읽기 전용 단계입니다.");
const invalidResponse = () => error(502, "INVALID_BACKEND_RESPONSE", "서버 응답을 확인할 수 없습니다.");
const backendTimeout = () => error(504, "BACKEND_TIMEOUT", "서버 응답이 지연되고 있습니다.");
const timedOut = (response: Response) => response.status === 408 || response.status === 504;
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

function configuredDemoTokens(raw: string): Readonly<Record<string, string>> {
  try {
    const input: unknown = JSON.parse(raw);
    if (!object(input)) return {};
    const entries = Object.entries(input);
    if (entries.some(([role, token]) => !demoRoles.test(role) || typeof token !== "string" || token.length < 16 || !bearer.test(token))) return {};
    if (new Set(Object.values(input)).size !== entries.length) return {};
    return input as Record<string, string>;
  } catch {
    return {};
  }
}

export function gatewayConfig(): GatewayConfig {
  return {
    baseUrl: process.env.HANARO_API_BASE_URL ?? "",
    buildingId: process.env.HANARO_BUILDING_ID ?? "building-2",
    localToken: process.env.HANARO_LOCAL_ACCESS_TOKEN,
    demoTokens: configuredDemoTokens(process.env.HANARO_DEMO_TOKENS_JSON || "{}"),
  };
}

function servingOrigin(request: Request, url: URL): URL | null {
  // Next may construct request.url from its listener rather than the browser's host.
  const host = request.headers.get("host");
  if (host === null) return url;
  if (!/^(?:[a-z\d.-]+|\[[a-f\d:]+\])(?::\d+)?$/i.test(host)) return null;
  const forwarded = request.headers.get("x-forwarded-proto");
  const protocol = forwarded === "https" || forwarded === "http" ? `${forwarded}:` : url.protocol;
  try { return new URL(`${protocol}//${host}`); } catch { return null; }
}

export async function relay(request: Request, segments: string[], config = gatewayConfig(), send: typeof fetch = fetch): Promise<Response> {
  let base: URL;
  try { base = new URL(config.baseUrl); } catch { return error(503, "BACKEND_NOT_CONFIGURED", "백엔드 주소가 설정되지 않았습니다."); }
  if (base.username || base.password || base.search || base.hash || (base.protocol !== "https:" && !(base.protocol === "http:" && loopback(base.hostname)))) return error(503, "BACKEND_CONFIGURATION_INVALID", "백엔드 주소 설정을 확인해 주세요.");
  const url = new URL(request.url);
  const method = request.method;
  const serving = method === "GET" ? url : servingOrigin(request, url);
  if (!serving) return error(403, "ORIGIN_FORBIDDEN", "요청 출처를 확인할 수 없습니다.");
  const origin = method === "GET" ? null : request.headers.get("origin");
  const path = segments.join("/");
  const session = path === "session";
  const demoTokens = config.demoTokens ?? {};
  const localMode = process.env.HANARO_LOCAL_MODE === "1" && loopback(base.hostname);
  if (method === "GET" && path === "demo") {
    return Response.json({ roles: Object.keys(demoTokens), ...(config.institution && { local_chain: localMode }) },
      { headers: { "Cache-Control": "no-store" } });
  }
  const demoRole = session ? null : request.headers.get("X-Hanaro-Demo-Role");
  const demoToken = demoRole !== null && Object.hasOwn(demoTokens, demoRole) ? demoTokens[demoRole] : undefined;
  if (demoRole !== null && !demoToken) return error(403, "DEMO_ROLE_FORBIDDEN", "설정된 시연 역할을 선택해 주세요.");
  const publicRead = method === "GET" && path === `v1/ledger/${config.buildingId}` && url.searchParams.get("view") === "public";
  const fixtureWrites = localMode && config.fixtureWrites === true;
  const institutionToken = config.institution && demoToken && demoRole &&
    ![...unitRoles.values()].includes(demoRole);
  const allowedBuilding = (id: string) => id === config.buildingId || (institutionToken && /^building-[1-9]\d*$/.test(id));
  const scoped = segments[0] === "v1" && segments[1] === "buildings" && allowedBuilding(segments[2]);
  const ledger = segments[0] === "v1" && segments[1] === "ledger" && segments.length === 3 && allowedBuilding(segments[2]);
  const residentRole = scoped && segments[2] === config.buildingId && segments[3] === "residents" ? unitRoles.get(segments[4]) : undefined;
  const residentRead = Boolean(residentRole) && method === "GET" && segments.length === 5;
  const residentVote = Boolean(residentRole) && method === "POST" && segments.length === 7 &&
    segments[5] === "votes" && /^[1-9]\d*$/.test(segments[6]);
  if ((residentRead || residentVote) && demoRole !== null && demoRole !== residentRole)
    return error(403, "DEMO_ROLE_FORBIDDEN", "해당 세대의 역할이 필요합니다.");
  // Job GET may refresh receipts in DB. Block it together with financial writes.
  const writePath = segments[1] === "jobs" || (method !== "GET" && !session && !residentVote);
  if (writePath && demoRole && readOnlyRoles.has(demoRole)) return readOnly();
  if (writePath && !demoToken && !fixtureWrites) return readOnly();
  if (!["GET", "POST", "DELETE"].includes(method)) return error(405, "METHOD_NOT_ALLOWED", "지원하지 않는 요청입니다.");
  if (method !== "GET" && origin !== serving.origin) return error(403, "ORIGIN_FORBIDDEN", "요청 출처를 확인할 수 없습니다.");
  const cookie = request.headers.get("cookie")?.split(";").map(value => value.trim()).find(value => value.startsWith(cookieName + "="));
  let token = demoToken ?? cookie?.slice(cookieName.length + 1);
  if (!token && localMode) token = config.localToken;
  if (session && method === "DELETE") return new Response(null, { status: 204, headers: { "Set-Cookie": `${cookieName}=; Path=/api/hanaro; HttpOnly; SameSite=Strict; Max-Age=0`, "Cache-Control": "no-store" } });
  if (session && method === "POST") {
    try {
      const body = await request.json();
      if (typeof body.token !== "string" || !bearer.test(body.token) || Object.values(demoTokens).includes(body.token)) return error(422, "INVALID_ACCESS_TOKEN", "접속 코드를 확인해 주세요.");
      token = body.token;
    } catch { return error(422, "INVALID_JSON", "요청 내용을 확인해 주세요."); }
  }
  if (!token && !publicRead) return error(401, "UNAUTHENTICATED", "인증 공급이 준비되지 않았습니다.");
  const collection = scoped && segments.length === 4 && [
    "policy", "support", "settlement", "settlements", "claims", "requests", "grant-activity", "audit",
  ].includes(segments[3]);
  const history = scoped && segments.length === 5 &&
    ["settlement", "support"].includes(segments[3]) && segments[4] === "history";
  const claimPath = scoped && segments[3] === "claims" && /^[01]$/.test(segments[4]) && /^\d{6}$/.test(segments[5]) &&
    (segments.length === 6 || (segments.length === 7 && segments[6] === "history"));
  const numbered = scoped && ["requests", "proposals"].includes(segments[3]) && /^[1-9]\d*$/.test(segments[4]) &&
    (segments.length === 5 || (segments.length === 6 && segments[5] === "history"));
  const isGet = method === "GET" && (
    ["v1/actions", "v1/deployment", "v1/buildings", "v1/banks/accounts", "v1/interbank", "v1/vendors", "v1/demo/clock"].includes(path) ||
    (config.institution && path === "v1/support/outcomes") || ledger || collection || history || claimPath || numbered || residentRead ||
    (demoToken && path === "v1/demo/live-writes") ||
    (segments[0] === "v1" && segments[1] === "banks" && /^bank[A-H]$/.test(segments[2]) &&
      ["transactions", "customers", "activity"].includes(segments[3]) && segments.length === 4) ||
    (scoped && segments[3] === "policy" && segments[4] === "rules" && segments.length === 6 && /^0x[\da-f]{64}$/i.test(segments[5])) ||
    (segments.length === 3 && segments[0] === "v1" && segments[1] === "jobs" && uuid.test(segments[2]))
  );
  const isVote = fixtureWrites && method === "POST" && path === "v1/actions/vote";
  const isDemoAction = Boolean(demoToken) && method === "POST" && segments.length === 3 &&
    segments[0] === "v1" && segments[1] === "actions" && demoActions.has(segments[2]);
  const isDeposit = Boolean(demoToken) && method === "POST" && scoped && segments.length === 5 &&
    segments[3] === "settlement" && segments[4] === "deposit-confirmation";
  const isDispatch = method === "POST" && segments.length === 4 && segments[0] === "v1" && segments[1] === "jobs" && uuid.test(segments[2]) && segments[3] === "dispatch";
  if (!session && !isGet && !isVote && !isDemoAction && !isDeposit && !isDispatch && !residentVote) return error(404, "RESOURCE_NOT_ALLOWED", "지원하지 않는 요청입니다.");
  const basePath = base.pathname.replace(/\/$/, "");
  const upstream = new URL(base);
  upstream.pathname = `${basePath}/${session ? "v1/actions" : path}`;
  for (const [key, value] of url.searchParams) {
    const valid = key === "view" ? ["public", "member"].includes(value)
      : key === "include_activity" ? ["true", "false"].includes(value)
      : key === "building_id" ? allowedBuilding(value)
      : key === "settlement_id" ? value.length > 0 && value.length <= 32 && !value.includes("\x00")
      : key === "recipient" ? /^0x[\da-f]{40}$/i.test(value)
      : ["limit", "offset", "from_block", "to_block", "period"].includes(key) && /^\d+$/.test(value);
    if (!valid) return error(422, "INVALID_QUERY", "조회 조건을 확인해 주세요.");
    upstream.searchParams.set(key, value);
  }
  const headers = new Headers({ Accept: "application/json" });
  if (token && !publicRead) headers.set("Authorization", `Bearer ${token}`);
  let body: string | undefined;
  if (isVote || isDemoAction || isDeposit || residentVote) {
    if (!isDeposit && !residentVote) {
      const key = request.headers.get("Idempotency-Key");
      if (!key || key.length > 128) return error(422, "IDEMPOTENCY_KEY_REQUIRED", "요청 식별자가 필요합니다.");
      headers.set("Idempotency-Key", key);
    }
    try {
      const input = await request.json();
      if (!object(input) || ((isVote || isDemoAction) && ((typeof input.building_id !== "string" || !allowedBuilding(input.building_id)) || Object.keys(input).length !== 2 || !object(input.payload)))) return error(422, "INVALID_ACTION_PAYLOAD", "요청 내용을 확인해 주세요.");
      if (residentVote && (Object.keys(input).length !== 1 || typeof input.support !== "boolean")) return error(422, "INVALID_ACTION_PAYLOAD", "투표 요청 내용을 확인해 주세요.");
      if (isVote && object(input.payload) && (Object.keys(input.payload).length !== 2 || typeof input.payload.proposal_id !== "number" || !Number.isSafeInteger(input.payload.proposal_id) || input.payload.proposal_id < 1 || typeof input.payload.support !== "boolean")) return error(422, "INVALID_ACTION_PAYLOAD", "투표 요청 내용을 확인해 주세요.");
      body = JSON.stringify(input);
      headers.set("Content-Type", "application/json");
    } catch { return error(422, "INVALID_JSON", "요청 내용을 확인해 주세요."); }
  }
  const signal = AbortSignal.timeout(demoToken ? 120_000 : 60_000);
  const options = { cache: "no-store", redirect: "error", signal } as const;
  try {
    if (demoToken && writePath) {
      const capability = new URL(base);
      capability.pathname = `${basePath}/v1/actions`;
      const permission = await send(capability, { ...options, method: "GET", headers: new Headers({ Accept: "application/json", Authorization: `Bearer ${demoToken}` }) });
      if (timedOut(permission)) return backendTimeout();
      if (!permission.ok) return error(permission.status, "DEMO_ROLE_UNAVAILABLE", "백엔드에서 시연 역할을 확인할 수 없습니다.");
      const actions = await permission.json();
      if (actions?.chain_writes_enabled !== true) return readOnly();
    }
    const result = await send(upstream, { ...options, method: session ? "GET" : method, headers, body });
    if ((demoToken || publicRead) && timedOut(result)) return backendTimeout();
    if (!result.headers.get("content-type")?.includes("application/json")) return invalidResponse();
    const output = new Headers({ "Content-Type": "application/json", "Cache-Control": "no-store" });
    if (session && method === "POST" && result.ok) {
      output.set("Set-Cookie", `${cookieName}=${token}; Path=/api/hanaro; HttpOnly; SameSite=Strict; Max-Age=3600${origin?.startsWith("https://") ? "; Secure" : ""}`);
      return Response.json({ connected: true }, { headers: output });
    }
    const raw = await result.text();
    const secrets = Object.values(demoTokens);
    if (secrets.length && containsDemoToken(JSON.parse(raw), secrets)) return invalidResponse();
    return new Response(raw, { status: result.status, headers: output });
  } catch {
    if ((demoToken || publicRead) && signal.aborted) return backendTimeout();
    return error(503, "BACKEND_UNAVAILABLE", "서버 연결을 확인해 주세요.");
  }
}

function containsDemoToken(value: unknown, tokens: string[]): boolean {
  if (typeof value === "string") return tokens.some(token => value.includes(token));
  if (Array.isArray(value)) return value.some(item => containsDemoToken(item, tokens));
  return object(value) && Object.entries(value).some(([key, item]) => containsDemoToken(key, tokens) || containsDemoToken(item, tokens));
}
