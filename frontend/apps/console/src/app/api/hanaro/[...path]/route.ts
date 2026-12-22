import { gatewayConfig, relay } from "../../../../../../../shared/hanaro-gateway";
export const maxDuration = 130;
type Context = { params: Promise<{ path: string[] }> };
async function handle(request: Request, context: Context) {
  return relay(request, (await context.params).path, { ...gatewayConfig(), institution: true });
}
export const GET = handle;
export const POST = handle;
export const DELETE = handle;
