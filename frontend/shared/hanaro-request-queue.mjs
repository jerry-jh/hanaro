const maxConcurrentRequests = 3;
let activeRequests = 0;
/** @type {Set<() => void>} */
const pendingRequests = new Set();

/**
 * @template T
 * @param {() => Promise<T>} request
 * @param {AbortSignal} [signal]
 * @returns {Promise<T>}
 */
export function withHanaroRequest(request, signal) {
  return new Promise((resolve, reject) => {
    const start = () => {
      signal?.removeEventListener("abort", cancel);
      activeRequests += 1;
      void run();
    };
    const cancel = () => {
      pendingRequests.delete(start);
      reject(signal?.reason);
    };
    async function run() {
      try {
        resolve(await request());
      } catch (error) {
        reject(error);
      } finally {
        activeRequests -= 1;
        const next = pendingRequests.values().next().value;
        if (next) {
          pendingRequests.delete(next);
          next();
        }
      }
    }

    if (signal?.aborted) {
      reject(signal.reason);
    } else if (activeRequests < maxConcurrentRequests) {
      start();
    } else {
      pendingRequests.add(start);
      signal?.addEventListener("abort", cancel, { once: true });
    }
  });
}
