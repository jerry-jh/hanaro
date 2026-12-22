import type { Metadata } from "next";
import "pretendard/dist/web/static/pretendard.css";
import "./globals.css";
import "./resident-103.css";
import "./resident-104.css";
import "./resident-live.css";

export const metadata: Metadata = { title: "하나로" };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ko"><body>{children}</body></html>;
}
