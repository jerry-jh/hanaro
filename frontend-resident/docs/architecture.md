# 프론트엔드 아키텍처

## 구성 요소

```text
Next.js App Router (src/app)
         |
         v
화면 컴포넌트 (src/components)
         |
         v
DemoService (src/services/demo-service.ts)
         |
         v
상태 전이 및 정산 규칙 (src/domain)
         |
         v
Browser localStorage (현재 상태 저장 방식)
```

### 레이어 책임

| 레이어 | 역할 |
| --- | --- |
| `app` | URL 라우팅과 화면 진입점 |
| `components` | 레이아웃, 입력, 조회, 상태 및 거래 표시 |
| `domain/model.ts` | 역할별 명령 검사, 상태 전이, 잔액·거래 기록 |
| `domain/settlement.ts` | 확정 정산 내역 및 분배 기준 |
| `domain/routes.ts` | 화면 경로, 역할 메타데이터 |
| `services/demo-service.ts` | 화면의 데이터 로드·명령 실행 인터페이스 |

## 주요 업무 흐름

```text
공유주차 이용 확정
    → 정산금 확정 및 전달
    → 은행 계좌 입금·토큰 전환
    → 건물 대표 공동비용 지급 요청
    → 거주민 용역 확인 및 승인
    → 지급 조건 검사
    → 수취 업체 지급
    → 공동금고·은행·업체 거래 내역 반영
```

## 핵심 인터페이스

```ts
interface DemoService {
  load(): Promise<DemoState>;
  execute(role: Role, command: Command): Promise<Result>;
  newSession(): Promise<DemoState>;
}
```

화면은 `DemoService`를 통해 상태를 읽고 명령을 실행합니다. 서버 연동 시 서비스 구현체를 교체할 수 있도록 구성합니다.

### 데이터 처리 규칙

- 금액은 원 단위 정수로 계산합니다.
- 중복 정산과 중복 지급을 차단합니다.
- 요청 승인 조건 및 수취 업체·한도 조건을 검사합니다.
- 실패한 거래는 잔액을 변경하지 않습니다.
- 각 거래는 내부 ID와 상태, 관련 지급 내역을 기록합니다.
- 현재 저장 단위는 브라우저·도메인별 `localStorage`입니다. 별도 브라우저 간 데이터 동기화는 지원하지 않습니다.

## 배포

Next.js 빌드를 Vercel에 배포합니다. 프로젝트 루트에서 `vercel deploy --prod`를 실행하며, 브라우저 접속 주소는 Vercel이 발급합니다.