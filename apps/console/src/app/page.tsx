"use client";

// / 로 들어오면 마지막으로 연 기관 화면으로 (처음이면 구청)

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { lastOrgHref } from "@/lib/orgs";

export default function Home() {
  const router = useRouter();
  useEffect(() => {
    router.replace(lastOrgHref());
  }, [router]);
  return null;
}
