import type { DemoRole } from "./live-demo-flow";
import { withHanaroRequest } from "./hanaro-request-queue.mjs";
import { POST_TIMEOUT_MS } from "./hanaro-request-timeouts.mjs";

export const DEMO_READ_TIMEOUT_MS = 90_000;
export const DEMO_RESPONSE_DELAYED = "DEMO_RESPONSE_DELAYED";
const SIGNER_BUSY_RETRIES = 3;
const SIGNER_BUSY_RETRY_MS = 1_000;

export class DemoSignerBusyError extends Error {
  activeJobId: string | null;
  txHash: string | null;

  constructor(details?: { active_job_id?: unknown; tx_hash?: unknown } | null) {
    super("SIGNER_BUSY");
    const { active_job_id: jobId, tx_hash: hash } = details ?? {};
    this.activeJobId = typeof jobId === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(jobId) ? jobId : null;
    this.txHash = typeof hash === "string" && /^0x[0-9a-f]{64}$/i.test(hash) ? hash : null;
  }
}

type DemoRequestOptions = {
  signal?: AbortSignal; method?: "POST"; body?: object; idempotencyKey?: string;
  onSignerBusy?: (error: DemoSignerBusyError) => void;
};

export async function demoFetch<T>(path: string, role: DemoRole | "" = "", options: DemoRequestOptions = {}): Promise<T> {
  for (let retries = 0; ; retries++) {
    try {
      return await requestDemo<T>(path, role, options);
    } catch (error) {
      if (options.signal?.aborted && options.signal.reason?.name === "TimeoutError") throw new Error(DEMO_RESPONSE_DELAYED);
      if (!(error instanceof DemoSignerBusyError) || !options.onSignerBusy || retries >= SIGNER_BUSY_RETRIES) throw error;
      options.onSignerBusy(error);
      await new Promise((resolve) => setTimeout(resolve, SIGNER_BUSY_RETRY_MS));
    }
  }
}

function requestDemo<T>(path: string, role: DemoRole | "", options: DemoRequestOptions): Promise<T> {
  return withHanaroRequest(async () => {
    const timeout = AbortSignal.timeout(options.method === "POST" ? POST_TIMEOUT_MS : DEMO_READ_TIMEOUT_MS);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    try {
      const response = await fetch(`/api/hanaro${path}`, {
        method: options.method ?? "GET",
        cache: "no-store",
        signal,
        headers: {
          Accept: "application/json",
          ...(role ? { "X-Hanaro-Demo-Role": role } : {}),
          ...(options.body ? { "Content-Type": "application/json" } : {}),
          ...(options.idempotencyKey ? { "Idempotency-Key": options.idempotencyKey } : {}),
        },
        body: options.body ? JSON.stringify(options.body) : undefined,
      });
      if (response.status === 408 || response.status === 504) throw new Error(DEMO_RESPONSE_DELAYED);
      const data = await response.json().catch(() => {
        signal.throwIfAborted();
        return null;
      });
      if (!response.ok) {
        const code = data?.error?.code;
        if (response.status === 409 && code === "SIGNER_BUSY") throw new DemoSignerBusyError(data.error.details);
        throw new Error(typeof code === "string" && /^[A-Z0-9_]{1,64}$/.test(code) ? code : `HTTP_${response.status}`);
      }
      if (!data || typeof data !== "object") throw new Error("INVALID_BACKEND_RESPONSE");
      return data as T;
    } catch (error) {
      if (signal.aborted && signal.reason?.name === "TimeoutError") throw new Error(DEMO_RESPONSE_DELAYED);
      throw error;
    }
  }, options.signal);
}
