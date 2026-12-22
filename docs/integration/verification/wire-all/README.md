# 로컬 Anvil과 Real 화면 대조

이 기록은 은행 다섯 곳을 사용한 이전 배포의 검증이다. 결과 JSON의 화면 발췌문에서 폐기된 최소 개방 기준 문구를 제거하고 면수 단위를 정리했다. 거래 해시, 블록, 금액과 스크린샷은 당시 실행 기록이다.

새 로컬 배포와 임시 PostgreSQL에서 실행했다. PC·모바일 실연동 시연으로 각각 청소비 80,000원을 지급했다. 이어 구청 지원금 심사 승인·보류·반려, 100,000원과 40,000원 배정, 도색비 100,000원과 조명비 20,000원 지급, 배정액과 미배정 예산 반납을 검증했다. 지급 제한 사전 거절에는 거래 해시가 없었다. 은행 D 발행 중단 중 제출한 지급은 영수증 상태 0이었고, 소각·이체·발행 호출의 트레이스와 함께 모든 비교 잔액과 요청 상태가 유지됐다. [실행 기록](results.json)

PC 표준 화면 35곳과 102·103·104호 화면 26곳의 대조가 통과했다. 실연동 시연 스크린샷 18장은 별도 출력에 있다. 공개장부 잔액은 각 응답의 블록에서 재조회했다. 선택한 업무 표의 건물 몫, 지원금액, 송·수취 은행, 거래 해시 및 계정 잔액은 별도 체인 조회와 비교했다. 세대별 11월 혜택 25,000원 중 관리비 감액에 적용한 주차수익은 10,000원이었다. 11월 지급 상세의 금액, 재원, 거래 해시도 각 세대 화면에서 대조했다. 102호 찬성과 103호 반대는 DB에 저장되었고 체인 표 집계는 그대로였다.

- [구청 지원금 사용·반납](pc-district-voucher.png)
- [한국은행 은행 간 결제](pc-bok-interbank.png)
- [은행 B 수신 거래](pc-bank-b-receive.png)
- [104호 세대별 혜택](mobile-104-before-return-0.png)
- [104호 월 지급 상세](mobile-104-payment.png)
- [102호 DB 찬성 기록](mobile-102-ballot.png)

## 재현

저장소 루트에서 [로컬 검증 준비](../../LIVE_WRITES.md#로컬-검증)를 마치고 아래 명령을 실행한다. 이 실행은 브라우저와 PostgreSQL을 Docker로 구동한다. 탭별 원본 스크린샷은 `.frontend-verification/wire-all/`, 거래 시연 화면은 `.frontend-verification/live-writes/`에 저장된다.

```sh
HANARO_WIRE_ALL=1 HANARO_LIVE_DOCKER=1 node tools/live_writes_browser.mjs
python3 tools/wire_all_matrix.py /path/to/audit-1123.matrix.tsv \
  .frontend-verification/wire-all/results.json docs/integration/verification
```

## 감사 항목의 판정

기존 매트릭스의 Real을 포함한 C·D·E 996행을 원본 행 번호와 함께 재분류했다. A 648행은 체인 경로, B 35행은 DB나 서버 설정, UI 235행은 화면 이동·입력·상태 표기다. E 78행에는 원천 미연결, 기존 화면에서 제거된 기능 및 항목별 대조 미완료를 기록했다. C는 0행이다. `API 표본`은 해당 조회의 응답 예시이며 A·B의 84행은 별도 실측값을 채우지 못했다. 화면 단위 검증 범위와 개별 표시값의 실측 여부는 각 행의 근거 열에서 확인할 수 있다. [재분류 매트릭스](../wire-all-matrix.tsv) · [잔여 항목](../wire-all-remaining.tsv)
