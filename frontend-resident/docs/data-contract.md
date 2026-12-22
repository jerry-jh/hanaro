# 데이터 모델

## 주요 엔티티

| 엔티티 | 필드 예시 | 용도 |
| --- | --- | --- |
| Building | buildingId, name, location | 건물 식별 |
| Settlement | settlementId, buildingId, period, grossAmount, feeAmount, buildingShare | 확정 정산 |
| Payment | paymentId, buildingId, recipientId, amount, purpose, status | 공동기금 지급 |
| Approval | paymentId, approverId, decision, approvedAt | 주민 승인 |
| Transaction | transactionId, from, to, amount, asset, status, createdAt | 지급 및 기록 |
| UsageRecord | buildingId, spaceId, openedAt, usedAt | 공유주차 실적 |

## 형식

| 항목 | 형식 |
| --- | --- |
| 금액 | 원 단위 정수(음수 금지) |
| 기간 | `YYYY-MM` |
| 시각 | 시간대 포함 ISO 8601 |
| 거래 상태 | 명시적 enum |
| 식별자 | 외부 원천 ID 또는 내부 고유 ID |
| 빈 데이터 | `null`과 0을 구별 |

중복 정산 ID, 변경된 원천 기록, 취소 및 재정산은 별도 상태로 식별합니다. 개인정보는 조회 목적에 필요한 최소한만 사용합니다.

프론트의 데이터 형태는 `src/domain/model.ts`와 `src/domain/settlement.ts`를 참조합니다.