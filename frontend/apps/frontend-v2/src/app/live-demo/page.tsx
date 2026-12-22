import { RESIDENT_BUILDING } from "../../../../../shared/deployment";
import type { Metadata } from "next";
import Link from "next/link";
import { LiveDemo } from "../../../../../shared/live-demo";
import "./mobile-live-demo.css";

export const metadata: Metadata = { title: "실연동 시연 | 하나로" };

export const dynamic = "force-dynamic";

export default function LiveDemoPage() {
  return (
    <div className="resident-103 mobile-live-demo">
      <header className="mobile-live-demo__header">
        <span className="service-name">하나로</span>
        <Link className="resident-demo-link" href="/?mode=real">주민 화면</Link>
      </header>
      <main className="mobile-live-demo__content">
        <LiveDemo buildingId={process.env.HANARO_BUILDING_ID ?? RESIDENT_BUILDING} localChain={process.env.HANARO_LOCAL_MODE === "1"} />
      </main>
    </div>
  );
}
