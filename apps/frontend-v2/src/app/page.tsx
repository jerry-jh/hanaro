import { ResidentDemo } from "../components/resident-demo";

export default async function Page({ searchParams }: {
  searchParams: Promise<{ frame?: string; resident?: string; preview?: string }>;
}) {
  const params = await searchParams;
  const apiEnabled=!!process.env.HANARO_API_BASE_URL && params.preview !== "1";
  return <ResidentDemo framed={params.frame !== "off"} initialResident={params.resident === "102" || params.resident === "103" || params.resident === "104" ? params.resident : apiEnabled ? "104" : "102"} apiEnabled={apiEnabled} buildingId={process.env.HANARO_BUILDING_ID??"building-1"} />;
}
