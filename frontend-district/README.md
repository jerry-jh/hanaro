# HANARO Deposit Token Frontend

하나금융TI 연계 예금토큰 서비스의 프론트엔드입니다. 공유주차 수익 정산, 건물 공동금고, 주민 승인, 조건부 지급 및 은행 간 결제 흐름을 제공합니다.

## 기술 스택

| 구분 | 기술 |
| --- | --- |
| Framework | Next.js 16 (App Router), React 19 |
| Language | TypeScript |
| Styling | Tailwind CSS 4, CSS custom properties |
| Font | Pretendard |
| State | `DemoService` 인터페이스 및 브라우저 저장소 어댑터 |
| Test | Node.js test runner, ESLint, TypeScript |

## 시작하기

Node.js 22.18 이상과 npm이 필요합니다.

```bash
npm ci
npm run dev
```

개발 서버: `http://localhost:3000`

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

## Vercel 배포
https://hanaro-deposit-token-frontend.vercel.app
```bash
npm install -g vercel
vercel login
vercel link
vercel deploy --prod
```

배포 대상은 프로젝트 루트 디렉터리입니다. Vercel의 Framework Preset은 **Next.js**이며, 별도의 환경변수는 현재 필요하지 않습니다. GitHub 연동은 필수가 아닙니다.

## 화면 구성

| 경로 | 기능 | 레이아웃 |
| --- | --- | --- |
| `/`, `/console` | 전체 서비스 흐름 및 거래 현황 | PC |
| `/representative` | 건물 대표: 공동금고 지출 요청 | 모바일 |
| `/resident` | 거주민: 용역 확인 및 승인 | 모바일 |
| `/vault` | 공동금고 잔액·거래 내역 | 모바일 |
| `/platform` | 공유주차 정산 내역 전달 | PC |
| `/console/bank-a` | 입금 확인, 토큰 전환 및 지급 조건 검증 | PC |
| `/console/bank-b` | 지급 수신 및 거래 현황 | PC |
| `/console/central-bank` | 기관 간 결제 현황 | PC |
| `/console/district` | 지자체 관련 항목 | PC |
| `/console/vendor` | 지급 수취 업체 내역 | PC |
| `/console/operations` | 시연 진행 초기화 및 상태 확인 | PC |

## 프로젝트 구조

```text
src/
  app/                 Next.js 라우트, 글로벌 스타일
  components/          공통 UI, 화면 레이아웃 및 상호작용
  domain/              정산 규칙, 상태 전이, 거래 모델
  services/            상태 조회·명령 실행 서비스

docs/
  architecture.md      구성 요소 및 데이터 흐름
  design-guide.md      폰트, 색상 및 UI 규칙
  demo-guide.md        시나리오별 화면 조작 순서
  api-contract.md      연동 인터페이스
  data-contract.md     데이터 모델 및 표기 규칙
  requirements.md      화면·기능 요구사항
```

## 개발 문서

- [아키텍처](docs/architecture.md)
- [디자인 가이드](docs/design-guide.md)
- [시연 사용 설명서](docs/demo-guide.md)
- [기능 요구사항](docs/requirements.md)
- [API 인터페이스](docs/api-contract.md)
- [데이터 모델](docs/data-contract.md)
