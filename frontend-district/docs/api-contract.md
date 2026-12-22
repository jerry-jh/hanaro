# API 인터페이스 설계

## 프론트 서비스 경계

`src/services/demo-service.ts`의 `DemoService`는 상태 조회, 명령 실행, 세션 초기화를 정의합니다.

```ts
interface DemoService {
  load(): Promise<DemoState>;
  execute(role: Role, command: Command): Promise<Result>;
  newSession(): Promise<DemoState>;
}
```

## HTTP API 인터페이스 (설계안)

| Method | Path | 기능 |
| --- | --- | --- |
| GET | `/api/v1/me` | 사용자·기관 권한 조회 |
| GET | `/api/v1/buildings/{buildingId}/vault` | 건물 공동금고 잔액·거래 조회 |
| POST | `/api/v1/settlements` | 확정 정산 제출 |
| POST | `/api/v1/settlements/{id}/conversion` | 계좌 입금 확인·토큰 전환 |
| POST | `/api/v1/buildings/{id}/payments` | 공동금고 지급 요청 |
| POST | `/api/v1/payments/{id}/approvals` | 주민 승인 |
| POST | `/api/v1/payments/{id}/service-confirmations` | 용역 완료 확인 |
| POST | `/api/v1/payments/{id}/execute` | 지급 조건 검사·실행 |
| GET | `/api/v1/transactions/{id}` | 거래 상세 및 상태 조회 |

경로와 요청 형식은 백엔드 합의 후 확정합니다. 상태 변경 요청에는 중복 방지 키와 서버 권한 검증이 필요합니다.

## 응답 기준

- 금액: 원 단위 정수
- 식별자: 정산 ID, 지급 요청 ID, 거래 ID
- 상태: 접수, 검증, 대기, 완료, 거부, 실패 등 유형별 정의
- 시간: ISO 8601(시간대 포함)
- 실패 응답: 오류 코드, 설명, 재시도 가능 여부