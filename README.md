# 하나로 통합 작업공간

`integrated` 브랜치에는 로컬 **`hanaro/` 폴더의 프로젝트 구조**를 반영했습니다. GitHub 저장소 루트가 로컬 `hanaro/`에 대응합니다.

```text
hanaro/
├── back/                 # FastAPI, Alembic, 백엔드 테스트·문서
├── contracts-main/       # Solidity, ABI, 계약 테스트·배포 명세
├── frontend-district/    # PC 기관 프론트
│   └── apps/console/     # 현재 실행할 PC 앱
├── frontend-resident/    # 주민 프론트
│   └── apps/frontend-v2/ # 현재 실행할 모바일 앱
├── docs/                 # 프론트 연동·실행 문서와 공개 검증 자료
└── tools/                # 프론트 검증·표시 데이터 생성 도구
```

## 프론트 담당자 시작하기

**[테스트 화면 실행 안내](docs/FRONTEND_TEST_RUNBOOK.md)**에 Node 설치 조건, PC·모바일 실행, 기존 목업 전환과 컨트랙트 검증 결과 확인 방법을 정리했습니다. 목업에는 백엔드·DB·Anvil·인증 토큰이 필요 없습니다.

```sh
git clone --branch integrated --single-branch https://github.com/INHA-HANARO-2026/backend.git hanaro-integrated
cd hanaro-integrated/frontend-district/apps/console
npm ci
node node_modules/next/dist/bin/next dev -H 127.0.0.1 -p 3102
```

목업: http://127.0.0.1:3102/district?mode=mock

저장된 컨트랙트 검증 결과: http://127.0.0.1:3102/district?mode=mock&results=contract

## 문서 위치

- [프론트 화면·API 매핑](docs/FRONTEND_API_MAPPING.md)
- [프론트 통합 결과](docs/FRONTEND_BACKEND_INTEGRATION_REPORT.md)
- [배포·인수 체크리스트](docs/FRONTEND_DEPLOYMENT_CHECKLIST.md)
- [백엔드 안내](back/README.md)
- [백엔드 FE API 가이드](back/docs/FE_API_GUIDE.md)
- [컨트랙트 안내](contracts-main/README.md)

백엔드 파일은 기존 내용으로 `back/`에 배치했습니다. 백엔드를 별도로 실행할 때는 `back/`을 작업 디렉터리로 사용하고, `CONTRACT_ROOT=../contracts-main`, `CHAIN_ABI_ROOT=../contracts-main/abi` 등 이동한 경로를 명시해야 합니다. 기존 `back/Dockerfile`과 배포 설명에는 이전 단독 루트 구조를 전제로 한 경로가 있으므로, 배포 전 build context·COPY 경로·Railway root 설정을 별도로 인수해야 합니다. 이번 업로드에서는 운영 배포나 환경변수 변경을 실행하지 않았습니다.

개인 `.env`, 개인키, DB·백업, 설치된 의존성, 빌드·캐시 및 로컬 실행용 배포 파일은 업로드 대상에서 제외했습니다. 계약 검증 표시에 필요한 과거 로컬 증거는 기존에 추적되던 검증 자료만 `back/docs/verification/`로 옮겼습니다.
