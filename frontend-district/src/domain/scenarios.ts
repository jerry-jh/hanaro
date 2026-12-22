export interface Scene {
  id: number;
  title: string;
  description: string;
  status: "interactive" | "reference";
  facts: string[];
  assumption?: string;
  connection: string;
}
export const scenes: Scene[] = [
  {
    id: 0,
    title: "세 계층과 참여 지갑",
    description: "서비스 → 은행별 예금토큰 → 기관용 디지털화폐",
    status: "reference",
    facts: [
      "건물·구청: 은행 A",
      "청소·도색 업체: 은행 B",
      "등록 지갑 목록으로 허가형 원장 모사",
    ],
    assumption:
      "실제 GIWA·한강 미연결. 기관 역할 서명은 향후 시연 서버가 대행하는 제안.",
    connection: "지갑 목록·체인 어댑터 연결 예정",
  },
  {
    id: 1,
    title: "개방 안건과 주민 투표",
    description: "가상 빌라 1동 · 8세대 · 5면 개방",
    status: "reference",
    facts: [
      "월정액 40,000원 · 4면 판매",
      "찬성 6 · 반대 1 · 미투표 1",
      "수익: 청소비 / 지원: 운영보전금 / 지원금: 주차장 도색",
      "안건 AG-2026-10-001",
    ],
    assumption:
      "가결 기준 미확인. 예시 표만 제공하며 가결 판정·법정 결의 대체 없음.",
    connection: "안건 편집·투표 저장·의결 결과 검증 미구현",
  },
  {
    id: 2,
    title: "주차 수익으로 청소비 지급",
    description: "정산 제출부터 주민 승인, 은행 간 결제까지",
    status: "interactive",
    facts: [
      "결제 160,000 − PG 4,800 = 155,200원",
      "플랫폼 62,080 / 건물 93,120원",
      "청소비 80,000원 → 일반 토큰 13,120원",
    ],
    assumption: "주민 2인 승인·월 한도 80,000원·수취인·용역 조건은 모사 규칙.",
    connection: "MockDemoService → 실제 서버 API로 교체 예정",
  },
  {
    id: 3,
    title: "운영보전금 지급",
    description: "개방 유지 기록과 구청 역할 승인",
    status: "reference",
    facts: [
      "5면 × 20,000원 = 100,000원 운영보전금",
      "빌라 2동: 3면 개방 → 최소 5면 미달, 보류 예시",
      "허용 범위: 주차장 유지·관리 / 기한: 2026-12-31",
      "예시 승인 번호 DIST-OP-2026-10-001",
    ],
    assumption:
      "지급 방식·금액·최소 개방·기한은 시연 설정. 실제 행정 지침 미확인.",
    connection: "개방 기록 제출·구청 승인·운영보전금 발행 미구현",
  },
  {
    id: 4,
    title: "과태료 연계 인센티브",
    description: "불법 주정차 과태료 일부(제안)",
    status: "reference",
    facts: [
      "빌라 1동: 4/5 = 80% → 4 × 10,000원 = 40,000원",
      "합계 운영보전금 140,000원",
      "아파트 1동: 6/10 = 60% → 반려·예산 잔액 불변 예시",
      "예시 승인 번호 DIST-IN-2026-10-001",
    ],
    assumption:
      "80% 이상을 예시 적격 기준으로 제안. 실제 재원 사용·정책·승인 기준 미확인.",
    connection: "사용 실적 제출·예산 검증·인센티브 발행 미구현",
  },
  {
    id: 5,
    title: "운영보전금 사용과 반납",
    description: "도색비 120,000원 → 남은 20,000원 기한 후 반납",
    status: "reference",
    facts: [
      "운영보전금 100,000원 먼저 + 인센티브 20,000원 사용",
      "구청 범위·기한 AND 주민 승인 모두 필요",
      "정수기 렌탈·주민 승인 없음 → 거부 예시",
      "업체의 최종 수령 토큰은 조건 없는 일반 토큰",
    ],
    assumption:
      "도색 주민 2인 승인 제안, 사용 순서·자동반납은 시연 설정. 청소비 월 한도와 별개.",
    connection: "운영보전금 조건 엔진·원자 결제·반납 미구현",
  },
  {
    id: 6,
    title: "같은 거래, 같은 근거",
    description: "세 역할에서 내부 시연 거래 ID로 추적",
    status: "reference",
    facts: [
      "전체 장면 완료 목표: 일반 13,120원 / 운영보전금 0원",
      "목표 월거래 6건: 입금 3 · 지급 2 · 반납 1",
      "목표 은행 간 결제 2건 / 200,000원",
    ],
    assumption:
      "위 수치는 전체 장면의 목표 예시. 현재 실행 결과는 장면 2만 집계.",
    connection: "장면 2 실제 목업 로그 제공, 전체 월거래 집계 연동 예정",
  },
];
export const openingRecords = [
  {
    building: "가상 빌라 1동",
    open: 5,
    sold: 4,
    utilization: "80%",
    operating: "승인 예시",
    incentive: "승인 예시",
  },
  {
    building: "가상 빌라 2동",
    open: 3,
    sold: null,
    utilization: "자료 없음",
    operating: "보류 예시",
    incentive: "미제출 예시",
  },
  {
    building: "가상 아파트 1동",
    open: 10,
    sold: 6,
    utilization: "60%",
    operating: "미제출 예시",
    incentive: "반려 예시",
  },
];
