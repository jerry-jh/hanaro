import { ChainEnvironment } from "@/lib/chain-environment";
import type { Metadata } from "next";
import "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
import "./globals.css";

// 탭 제목은 화면마다 '구청 · 대시보드' 형식 (공통 틀이 바꿈). 파비콘은 app/icon.svg
export const metadata: Metadata = {
  title: "공유주차 기관 콘솔",
  description: "공유주차 기관 업무 화면 시안",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body><ChainEnvironment>{children}</ChainEnvironment></body>
    </html>
  );
}
