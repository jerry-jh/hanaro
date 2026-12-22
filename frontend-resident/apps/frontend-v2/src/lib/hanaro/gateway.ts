/** Server-side, fixed-origin backend relay. Never imported by a client component. */
export type GatewayConfig = { baseUrl: string; buildingId: string; localToken?: string; fixtureWrites?: boolean };
const cookieName = "hanaro_access";
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const loopback = (host: string) => ["localhost", "127.0.0.1", "[::1]"].includes(host);
const error = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store" } });

export function gatewayConfig(): GatewayConfig {
  return { baseUrl: process.env.HANARO_API_BASE_URL ?? "", buildingId: process.env.HANARO_BUILDING_ID ?? "building-1", localToken: process.env.HANARO_LOCAL_ACCESS_TOKEN };
}

export async function relay(request: Request, segments: string[], config = gatewayConfig(), send: typeof fetch = fetch): Promise<Response> {
  let base: URL;
  try { base = new URL(config.baseUrl); } catch { return error(503, "BACKEND_NOT_CONFIGURED", "백엔드 주소가 설정되지 않았습니다."); }
  if (base.username || base.password || base.search || base.hash || (base.protocol !== "https:" && !(base.protocol === "http:" && loopback(base.hostname)))) return error(503, "BACKEND_CONFIGURATION_INVALID", "백엔드 주소 설정을 확인해 주세요.");
  const url = new URL(request.url);
  const method = request.method;
  const publicRead = method === "GET" && segments.join("/") === `v1/ledger/${config.buildingId}` && url.searchParams.get("view") === "public";
  const fixtureWrites = config.fixtureWrites === true && loopback(base.hostname) && loopback(url.hostname);
  // Job GET may refresh receipts in DB. Block it together with financial writes.
  if (!fixtureWrites && (segments[1] === "jobs" || (method !== "GET" && segments[0] !== "session"))) return error(403, "READ_ONLY_MODE", "현재 읽기 전용 단계입니다.");
  if (!["GET", "POST", "DELETE"].includes(method)) return error(405, "METHOD_NOT_ALLOWED", "지원하지 않는 요청입니다.");
  if (method !== "GET" && request.headers.get("origin") !== url.origin) return error(403, "ORIGIN_FORBIDDEN", "요청 출처를 확인할 수 없습니다.");
  const cookie = request.headers.get("cookie")?.split(";").map(value => value.trim()).find(value => value.startsWith(cookieName + "="));
  let token = cookie?.slice(cookieName.length + 1);
  if (!token && loopback(url.hostname) && loopback(base.hostname)) token = config.localToken;
  const session = segments.length === 1 && segments[0] === "session";
  if (session && method === "DELETE") return new Response(null, { status: 204, headers: { "Set-Cookie": `${cookieName}=; Path=/api/hanaro; HttpOnly; SameSite=Strict; Max-Age=0`, "Cache-Control": "no-store" } });
  if (session && method === "POST") {
    try {
      const body = await request.json();
      if (typeof body.token !== "string" || !/^[A-Za-z0-9._~+\/-]{1,4096}={0,2}$/.test(body.token)) return error(422, "INVALID_ACCESS_TOKEN", "접속 코드를 확인해 주세요.");
      token = body.token;
    } catch { return error(422, "INVALID_JSON", "요청 내용을 확인해 주세요."); }
  }
  if (!token && !publicRead) return error(401, "UNAUTHENTICATED", "인증 공급이 준비되지 않았습니다.");
  const path = segments.join("/");
  const building = `v1/buildings/${config.buildingId}`;
  const isGet = method === "GET" && (
    path === "v1/actions" || path === `v1/ledger/${config.buildingId}` || path === `${building}/policy` || path === `${building}/support` ||
    (segments.slice(0,4).join("/") === `${building}/claims` && segments.length === 6 && /^[01]$/.test(segments[4]) && /^\d{6}$/.test(segments[5])) ||
    (segments.slice(0, 4).join("/") === `${building}/proposals` && segments.length === 5 && /^[1-9]\d*$/.test(segments[4])) ||
    (segments.slice(0, 4).join("/") === `${building}/requests` && segments.length === 5 && /^[1-9]\d*$/.test(segments[4])) ||
    (segments.length === 3 && segments[0] === "v1" && segments[1] === "jobs" && uuid.test(segments[2]))
  );
  const isVote = method === "POST" && path === "v1/actions/vote";
  const isDispatch = method === "POST" && segments.length === 4 && segments[0] === "v1" && segments[1] === "jobs" && uuid.test(segments[2]) && segments[3] === "dispatch";
  if (!session && !isGet && !isVote && !isDispatch) return error(404, "RESOURCE_NOT_ALLOWED", "지원하지 않는 요청입니다.");
  const upstream = new URL(base.toString());
  upstream.pathname = `${base.pathname.replace(/\/$/, "")}/${session ? "v1/actions" : path}`;
  for (const [key, value] of url.searchParams) {
    if (!["view", "include_activity", "limit", "offset", "from_block", "to_block"].includes(key)) return error(422, "INVALID_QUERY", "조회 조건을 확인해 주세요.");
    if (key === "view" ? value !== "public" : key === "include_activity" ? value !== "true" : !/^\d+$/.test(value)) return error(422, "INVALID_QUERY", "조회 조건을 확인해 주세요.");
    upstream.searchParams.set(key, value);
  }
  const headers = new Headers({ Accept: "application/json" });
  if (token && !publicRead) headers.set("Authorization", `Bearer ${token}`);
  let body: string | undefined;
  if (isVote) {
    const key = request.headers.get("Idempotency-Key");
    if (!key || key.length > 128) return error(422, "IDEMPOTENCY_KEY_REQUIRED", "요청 식별자가 필요합니다.");
    try {
      const input = await request.json();
      if (input.building_id !== config.buildingId || Object.keys(input).some(key => !["building_id", "payload"].includes(key)) || !input.payload || Object.keys(input.payload).some(key => !["proposal_id", "support"].includes(key)) || !Number.isSafeInteger(input.payload.proposal_id) || input.payload.proposal_id < 1 || typeof input.payload.support !== "boolean") return error(422, "INVALID_ACTION_PAYLOAD", "투표 요청 내용을 확인해 주세요.");
      body = JSON.stringify(input); headers.set("Idempotency-Key", key); headers.set("Content-Type", "application/json");
    } catch { return error(422, "INVALID_JSON", "요청 내용을 확인해 주세요."); }
  }
  try {
    const result = await send(upstream, { method: session ? "GET" : method, headers, body, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(60_000) });
    if (!result.headers.get("content-type")?.includes("application/json")) return error(502, "INVALID_BACKEND_RESPONSE", "서버 응답을 확인할 수 없습니다.");
    const output = new Headers({ "Content-Type": "application/json", "Cache-Control": "no-store" });
    if (session && method === "POST" && result.ok) {
      output.set("Set-Cookie", `${cookieName}=${token}; Path=/api/hanaro; HttpOnly; SameSite=Strict; Max-Age=3600${url.protocol === "https:" ? "; Secure" : ""}`);
      return Response.json({ connected: true }, { headers: output });
    }
    return new Response(await result.text(), { status: result.status, headers: output });
  } catch { return error(503, "BACKEND_UNAVAILABLE", "서버 연결을 확인해 주세요."); }
}
