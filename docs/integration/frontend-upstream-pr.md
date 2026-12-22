# 프런트 원본 반영 PR 초안

대상은 `INHA-HANARO-2026/frontend:main`입니다. 이 저장소의 프런트 통합 커밋에서 `frontend/` 아래의 변경만 가져옵니다. 원본의 최신 `main`에서 작업 브랜치를 만든 뒤, 통합 커밋의 diff를 생성해 한 단계의 디렉터리 접두사를 제거하고 적용합니다.

```sh
# all-in-one 저장소
git diff --binary d7ec238^ d7ec238 -- frontend/ > /tmp/hanaro-frontend.patch

# frontend 원본의 새 작업 브랜치
git apply --3way -p2 /tmp/hanaro-frontend.patch
```

충돌이 있으면 원본의 화면·CSS를 유지하고 Real API와 데이터 변환·테스트를 합칩니다. 원본의 두 앱에서 아래 명령을 실행한 뒤 파일 목록과 테스트 결과를 PR에 기록합니다.

```sh
npm ci && npm test && npm run typecheck && npm run lint && npm run build
```

## PR 제목

기관 콘솔과 주민 화면에 Real 공개장부 연동

## PR 본문

- 기관 콘솔의 직접 API 요청과 주민 화면의 서버 프록시를 통해 익명 공개장부를 조회합니다.
- URL과 화면에서 Mock과 Real을 전환합니다. Mock은 기존 화면과 예시 상태를 사용합니다. Real의 조회 실패는 화면에 표시합니다.
- 환경 설정 예시, 생성된 API 타입, 공개장부·모드 전환·오류 테스트를 포함합니다.
- 두 앱의 기존 화면과 모바일 증빙 표시를 유지합니다.

## 검증

- PC는 17개, 모바일은 31개 테스트를 기준으로 두 앱의 설치·타입 검사·린트·빌드를 확인합니다.
- Mock과 Real을 오가며 공개장부, 빈 상태, 조회 실패, 그리고 기존 화면으로의 복귀를 확인합니다.
- 원본 반영 PR을 병합한 다음 all-in-one에서 동기화 리허설과 통합 검사를 실행합니다.
