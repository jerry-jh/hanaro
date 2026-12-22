# 구버전 보관 기록

2026-11-22부터 현재 프론트엔드는 apps/console과 apps/frontend-v2를 기준으로 합니다. 기존 루트 src 앱과 해당 앱의 설정·문서·화면 이미지는 현재 트리에서 제거했습니다.

## 복구

- 복구 태그: archive/legacy-frontend-2026-11-22
- 태그 커밋: 37db98cfd5b5c8eb1305bf325a2badbd22f2931c
- 이 커밋은 기존 Vercel 운영 배포의 실제 소스입니다.
- 구버전 경로: 해당 태그의 루트 src/, docs/ 및 Next.js 설정.
- 정리 직전 main: 8dc40f420107a798947d74c9a396d16cbe11486b

현재 앱을 건드리지 않고 구버전을 확인하려면 별도 폴더로 엽니다.

```bash
git fetch origin --tags
git worktree add ../hanaro-legacy archive/legacy-frontend-2026-11-22
```

태그와 Git 기록에서 복구할 수 있으므로 구버전 소스 사본을 현재 앱 옆에 중복 보관하지 않습니다.

## 종료 대상 배포

- 프로젝트: hanaro-deposit-token-frontend
- 주소: https://hanaro-deposit-token-frontend.vercel.app/
- 배포 ID: dpl_DBkmA4wNngFKbeddCj7kenYQBnCb
- 소스 브랜치: release/pr3-daf50b5

이 프로젝트는 구버전이며 현재 PC·모바일 앱의 배포 대상으로 사용하지 않습니다. 운영은 일시 중지 상태로 보관하고 복구가 필요한 경우에만 재개합니다.
