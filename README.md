# 하나로 프론트엔드

현재 개발 대상은 재현님의 PC 기관 콘솔과 주민 모바일 웹 두 앱입니다.

| 앱 | 소스 | 로컬 주소 | 안내 |
| --- | --- | --- | --- |
| PC 기관 콘솔 | [apps/console](apps/console) | http://localhost:3000 | [PC 안내](apps/console/README.md) |
| 주민 모바일 웹 | [apps/frontend-v2](apps/frontend-v2) | http://localhost:3010 | [모바일 안내](apps/frontend-v2/README.md) |

루트는 실행 명령과 문서를 모아두는 곳입니다. 기존 루트 앱은 현재 개발·배포 대상에서 제외했습니다. [구버전 보관 기록](docs/archive.md)

## 실행

Node.js 22.18 이상과 npm을 사용합니다. 루트에서 설치하면 두 앱의 의존성을 각각 준비합니다.

```bash
npm ci
```

각각 별도 터미널에서 실행합니다.

```bash
npm run dev:console
```

```bash
npm run dev:mobile
```

## 검사

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

두 앱의 타입·코드·빌드를 각각 검사합니다. npm test는 현재 테스트가 있는 모바일 앱을 검사합니다.

## 배포 기준

- PC 프로젝트 Root Directory: apps/console
- 모바일 프로젝트 Root Directory: apps/frontend-v2
- 루트를 Next.js 앱으로 배포하지 않습니다.
- 백엔드 주소·인증 설정은 각 앱의 문서를 따릅니다. 비공개 환경 파일은 Git에 넣지 않습니다.
- 두 앱의 화면·업무 로직은 정리 전 상태를 유지합니다.
