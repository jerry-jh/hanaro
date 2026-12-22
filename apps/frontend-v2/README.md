# 하나로 주민 모바일 웹

현재 주민 모바일 웹의 소스입니다. 휴대폰 프레임, 홈·자금 내역·투표, 102·103·104호 비교 화면을 유지합니다. 102·103·104는 UI 비교안이며 실제 사용자 인증 주체를 바꾸는 값이 아닙니다.

## 실행

레포 루트에서 npm run setup 후 npm run dev:mobile을 실행합니다. 이 폴더만 별도로 실행할 수도 있습니다.

```bash
npm ci
npm run dev -- --port 3010
```

- 104호: http://localhost:3010/?resident=104
- 103호: http://localhost:3010/?resident=103
- 102호: http://localhost:3010/?resident=102
- 기존 시안: http://localhost:3010/?resident=104&preview=1
- 프레임 숨기기: 주소에 frame=off 추가

## 백엔드 연결

[환경 설정 예시](.env.example)와 [백엔드 연동 문서](docs/backend-integration.md)를 따릅니다. HANARO_API_BASE_URL을 설정하면 103·104호가 실제 API를 사용합니다. 설정하지 않거나 preview=1이면 기존 시안을 보여줍니다. 102호는 기존 시안입니다. API 오류를 시안 값으로 대체하지 않습니다.

현재 로컬 설정은 조회 전용이며 실제 투표·지급 실행에 필요한 서명키·쓰기 설정은 비워둡니다. 청구액 API가 없는 항목은 —로 표시합니다.

## 검사와 배포

npm test, npm run typecheck, npm run lint, npm run build를 사용합니다. Vercel 배포 시 Root Directory는 apps/frontend-v2입니다.

[별도 공개 시안](https://hanaro-resident-v2-20261116.metricwasp64.chatgpt.site)은 정적 공유본이며 GitHub에서 자동 갱신되지 않습니다. 색상·프레임·시안 데이터의 구현은 src/app/resident-103.css, src/app/resident-104.css, src/data/에 있습니다.
