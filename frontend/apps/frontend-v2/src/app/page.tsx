import { RESIDENT_BUILDING } from "../../../../shared/deployment";
import { ResidentDemo } from "../components/resident-demo";

export default async function Page({ searchParams }: {
  searchParams: Promise<{ frame?: string; resident?: string; preview?: string; mode?: string; scenario?: string }>;
}) {
  const params = await searchParams;
  const apiEnabled=(params.mode === "real" || (!!process.env.HANARO_API_BASE_URL && params.mode !== "mock" && params.preview !== "1"));
  return <ResidentDemo latest={params.scenario === "latest"} framed={params.frame !== "off"} initialResident={params.resident === "102" || params.resident === "103" || params.resident === "104" ? params.resident : apiEnabled ? "104" : "102"} apiEnabled={apiEnabled} buildingId={process.env.HANARO_BUILDING_ID??RESIDENT_BUILDING} />;
}
