import { relay } from "../../../../../../../shared/hanaro-gateway";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 130;
type Context = { params: Promise<{ path: string[] }> };
async function handle(request: Request, context: Context) {
  return relay(request, (await context.params).path);
}
export const GET = handle;
export const POST = handle;
export const DELETE = handle;
