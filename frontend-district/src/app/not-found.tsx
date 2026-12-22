import Link from "next/link";
export default function NotFound() {
  return (
    <main className="standalone">
      <h1>화면을 찾을 수 없어요</h1>
      <p>시연 콘솔에서 역할을 다시 선택하세요.</p>
      <Link href="/console">콘솔로 이동</Link>
      <footer>
        <p>
          GIWA Sepolia · 모의 예금토큰(실제 예금 아님) · 프로젝트 한강 구조 모사
          · 실제 연동 없음
        </p>
        <p>목업 데이터·체인 미연결</p>
      </footer>
    </main>
  );
}
