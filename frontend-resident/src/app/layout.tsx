import type { Metadata } from "next";
import "pretendard/dist/web/static/pretendard.css";
import "./globals.css";
import "./device.css";
export const metadata: Metadata = {
  title: "하나로 | 공유주차 자금 흐름 시연",
  description: "주민의 승인부터 은행 간 결제까지. 목업 데이터·체인 미연결.",
};
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
