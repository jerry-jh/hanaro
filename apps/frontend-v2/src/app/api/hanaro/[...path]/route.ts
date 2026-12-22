import { relay } from "../../../../lib/hanaro/gateway";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ path: string[] }> };
async function handle(request: Request, context: Context) {
  return relay(request, (await context.params).path);
}
export const GET = handle;
export const POST = handle;
export const DELETE = handle;
