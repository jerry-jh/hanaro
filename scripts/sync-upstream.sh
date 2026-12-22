#!/usr/bin/env bash
set -euo pipefail

dry_run=false
case "$#:${1:-}" in
  0:) ;;
  1:--dry-run) dry_run=true ;;
  *) printf '사용법: %s [--dry-run]\n' "$0" >&2; exit 2 ;;
esac

cd -- "$(dirname -- "$0")/.."
state=sync/upstream.json
repositories=(contracts backend frontend)
branches=(main integrated main)
urls=(
  "${HANARO_CONTRACTS_URL:-https://github.com/INHA-HANARO-2026/contracts.git}"
  "${HANARO_BACKEND_URL:-https://github.com/INHA-HANARO-2026/backend.git}"
  "${HANARO_FRONTEND_URL:-https://github.com/INHA-HANARO-2026/frontend.git}"
)

scratch=$(mktemp -d "$(git rev-parse --git-path hanaro-sync.XXXXXX)")
refs="refs/hanaro-sync/${scratch##*/}"
lock="$(git rev-parse --git-path hanaro-sync.lock)"
locked=false
cleanup() {
  for repository in "${repositories[@]}"; do
    git update-ref -d "$refs/$repository"
  done
  if [[ -d "$scratch/backend" ]]; then
    git worktree remove --force "$scratch/backend"
  fi
  rmdir -- "$scratch"
  if "$locked"; then
    rmdir -- "$lock"
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if ! "$dry_run"; then
  if ! mkdir -- "$lock" 2>/dev/null; then
    printf '이 작업 트리에서 동기화가 실행 중입니다 (%s).\n' "$lock" >&2
    exit 1
  fi
  locked=true
  if [[ -n "$(git status --porcelain)" ]] || git rev-parse -q --verify MERGE_HEAD >/dev/null; then
    printf '동기화 전에 작업 트리의 변경과 진행 중인 병합을 정리하세요.\n' >&2
    exit 1
  fi
fi

changed=false
updates=()
for index in "${!repositories[@]}"; do
  repository=${repositories[$index]}
  branch=${branches[$index]}
  ref="$refs/$repository"
  previous=$(git show "HEAD:$state" | python3 -c \
    'import json, sys; print(json.load(sys.stdin)[sys.argv[1]])' "$repository")
  if ! [[ "$previous" =~ ^[a-f0-9]{40}$ ]]; then
    printf '%s에 기록된 %s SHA가 잘못되었습니다.\n' "$state" "$repository" >&2
    exit 1
  fi

  if ! GIT_TERMINAL_PROMPT=0 git -c credential.https://github.com.helper= \
    -c 'credential.https://github.com.helper=!gh auth git-credential' \
    fetch --quiet --no-tags --no-write-fetch-head -- "${urls[$index]}" "refs/heads/$branch:$ref"; then
    printf '%s/%s 가져오기 실패. GitHub 접근 권한과 gh 인증을 확인하세요.\n' "$repository" "$branch" >&2
    exit 1
  fi
  current=$(git rev-parse "$ref")
  if [[ "$previous" == "$current" ]]; then
    continue
  fi
  if ! git merge-base --is-ancestor "$previous" "$current"; then
    printf '%s/%s 기록이 %s에서 이어지지 않습니다.\n' "$repository" "$branch" "$previous" >&2
    exit 1
  fi

  changed=true
  updates[$index]=$current
  printf '%s/%s\n' "$repository" "$branch"
  git --no-pager log --reverse --format='  %h %s' "$previous..$current"
done

if ! "$changed"; then
  printf '새 커밋 없음\n'
  exit 0
fi
if "$dry_run"; then
  exit 0
fi

trailer='Co-authored-by: Codex <noreply@openai.com>'
for index in "${!updates[@]}"; do
  repository=${repositories[$index]}
  branch=${branches[$index]}
  current=${updates[$index]}
  subtree_commit=$current
  if [[ "$repository" == backend ]]; then
    # subtree split checks that its source prefix exists in the checkout.
    git worktree add --quiet --detach "$scratch/backend" "$current"
    subtree_commit=$(git -C "$scratch/backend" subtree split --quiet --prefix=back)
  fi

  message=$(printf 'Sync %s from upstream\n\nINHA-HANARO-2026/%s:%s %s\n\n%s' \
    "$repository" "$repository" "$branch" "$current" "$trailer")
  if ! git subtree merge --prefix="$repository" --message="$message" "$subtree_commit"; then
    printf '%s/%s 동기화를 중단했습니다. 충돌 파일을 확인하세요.\n' "$repository" "$branch" >&2
    git diff --name-only --diff-filter=U >&2
    exit 1
  fi

  python3 - "$state" "$repository" "$current" <<'PY'
import json
from pathlib import Path
import sys

state = Path(sys.argv[1])
upstream = json.loads(state.read_text(encoding="utf-8"))
upstream[sys.argv[2]] = sys.argv[3]
state.write_text(json.dumps(upstream, indent=2) + "\n", encoding="utf-8")
PY
  git add -- "$state"
  git commit -m "Record $repository upstream at $current" -m "$trailer" -- "$state"
done
