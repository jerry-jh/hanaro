# 세대 관리비 적재

관리비 원천 자료가 확보되면 `tools/seed_resident_fees.py`로 등록한다. 2026년 11월 시연에 사용할 원천 자료는 확보되지 않았다. 등록된 자료가 없는 세대는 주민 앱에서 `세대 관리비 기록 없음`으로 표시된다.

입력 파일은 UTF-8 JSON 배열이며 각 객체에 다음 필드가 필요하다.

| 필드 | 값 |
| --- | --- |
| `building_id` | 주민 API에서 사용하는 건물 ID |
| `resident` | 문자열 `102`, `103`, `104` 중 하나 |
| `period` | 해당 관리비의 시연 월을 나타내는 `YYYYMM` 정수 |
| `amount` | 원천 자료에 있는 감액 전 관리비, 원 단위의 0 이상 정수 |
| `evidence_reference` | 원천 자료를 확인할 수 있는 문서 참조 ID, 최대 256자 |

저장소 루트에서 백엔드 가상 환경으로 파일을 검증한다. 이 명령은 DB에 연결하지 않는다.

```sh
backend/.venv/bin/python tools/seed_resident_fees.py /path/to/fees.json
```

적재할 DB에 백엔드 마이그레이션을 적용하고, 환경 변수 `DATABASE_URL`에 대상 연결을 설정한 뒤 같은 명령에 `--apply`를 추가한다.

```sh
backend/.venv/bin/python tools/seed_resident_fees.py /path/to/fees.json --apply
```

건물·세대·시연 월이 같은 기존 행의 금액과 근거가 모두 일치하면 건너뛴다. 입력 파일에 같은 키가 두 번 나오거나 기존 자료와 충돌하면 전체 적재를 중단한다.
