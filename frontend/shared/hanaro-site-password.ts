import { createHash, timingSafeEqual } from "node:crypto";

export function enforceSitePassword(request: Request, next: () => Response): Response {
  const password = process.env.HANARO_SITE_PASSWORD;
  if (!password) return next();

  const encoded = /^Basic +([A-Za-z0-9+/]+={0,2})$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (encoded) {
    const credentials = Buffer.from(encoded, "base64");
    const separator = credentials.indexOf(58); // Colon between username and password.
    if (separator !== -1 && credentials.toString("base64") === encoded) {
      const supplied = createHash("sha256").update(credentials.subarray(separator + 1)).digest();
      const expected = createHash("sha256").update(password).digest();
      if (timingSafeEqual(supplied, expected)) {
        const response = next();
        // Keep protected pages and assets out of shared caches.
        response.headers.set("Cache-Control", "private, no-store");
        response.headers.append("Vary", "Authorization");
        return response;
      }
    }
  }

  return new Response(null, {
    status: 401,
    headers: {
      "WWW-Authenticate": 'Basic realm="Hanaro", charset="UTF-8"',
      "Cache-Control": "no-store",
    },
  });
}
