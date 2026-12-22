export type ApiMode = "http" | "mock";
export const configuredApiMode: ApiMode = process.env.NEXT_PUBLIC_HANARO_MODE === "real" ? "http" : process.env.NEXT_PUBLIC_HANARO_MODE === "mock" ? "mock" : process.env.NEXT_PUBLIC_API_BASE_URL ? "http" : "mock";
export function modeFromSearch(search:string, fallback:ApiMode):ApiMode {
  const value=new URLSearchParams(search).get("mode");
  return value === "mock" ? "mock" : value === "real" ? "http" : fallback;
}
export function getApiMode():ApiMode {
  return typeof window === "undefined" ? configuredApiMode : modeFromSearch(window.location.search,configuredApiMode);
}
export function modeHref(href:string,mode:ApiMode):string {
  const url=new URL(href,"http://local");
  url.searchParams.set("mode",mode === "mock" ? "mock" : "real");
  url.searchParams.delete("scenario");
  if(mode === "http") {url.searchParams.delete("mock_job");url.searchParams.delete("mock_writes");url.searchParams.delete("results");}
  return url.pathname+url.search+url.hash;
}
