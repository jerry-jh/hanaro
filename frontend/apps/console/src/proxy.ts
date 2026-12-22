import { NextResponse, type NextRequest } from "next/server";
import { enforceSitePassword } from "../../../shared/hanaro-site-password";

export function proxy(request: NextRequest) {
  return enforceSitePassword(request, () => NextResponse.next());
}
