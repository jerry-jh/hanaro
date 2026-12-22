"""Append reproducible source/endpoint inventories to the requested mapping document."""
import json
import re
from pathlib import Path

root=Path(__file__).resolve().parents[1]
path=root/'docs/integration/FRONTEND_API_MAPPING.md'
text=path.read_text(encoding='utf8').split('\n<!-- GENERATED INVENTORY -->')[0]
text+='\n<!-- GENERATED INVENTORY -->\n## 배포 OpenAPI 경로 전수 목록\n\n'
text+='아래는 캡처의 실제 경로다. Job GET은 읽기처럼 보여도 이번 단계에서 호출 금지다. public 예외는 서버의 view=public 런타임 분기로서 일반 Bearer OpenAPI 표기와 별도로 검증했다.\n\n'
text+='| Method | 경로 | 요청 / 성공 응답 타입 | 이번 범위 |\n|---|---|---|---|\n'
spec=json.loads((root/'docs/integration/verification/openapi.json').read_text(encoding='utf8'))
def names(schema):
    if '$ref' in schema:return schema['$ref'].split('/')[-1]
    if 'anyOf' in schema:return ' / '.join(names(x) for x in schema['anyOf'])
    return schema.get('type','—')
for route,operations in spec['paths'].items():
    for method,operation in operations.items():
        if method not in {'get','post','delete','put','patch'}:continue
        request=names(operation.get('requestBody',{}).get('content',{}).get('application/json',{}).get('schema',{}))
        responses=[]
        for status,response in operation.get('responses',{}).items():
            if status.startswith('2'):
                responses.append(status+': '+names(response.get('content',{}).get('application/json',{}).get('schema',{})))
        scope='운영 실행 금지' if method!='get' or '/jobs/' in route else 'S: 0003 전 차단' if '/settlement' in route else 'P: view=public만' if '/ledger/' in route else '진단/계약 조회' if route in {'/health','/openapi.json'} else 'A: 인증 인수 대기'
        text+=f'| {method.upper()} | `{route}` | {request} → {"; ".join(responses)} | {scope} |\n'
text+='\n## 앱·화면 소스 전수 목록\n\n화면별 연동 판정은 위 표를 적용한다. 아이콘·스크롤·shell·차트·상세 모달 등 공통 표시 컴포넌트는 직접 API를 호출하지 않으며 상위 store/props를 사용한다. 아래 목록은 실제 파일에서 생성했으며 존재하지 않는 화면을 가정하지 않았다.\n\n'
for label,folder in [('모바일','frontend/apps/frontend-v2/src'),('PC','frontend/apps/console/src')]:
    base=root/folder
    text+=f'### {label}\n\n| 파일 | 컴포넌트·함수 선언 |\n|---|---|\n'
    for sub in ['app','components']:
        for file in sorted((base/sub).rglob('*.tsx')):
            source=file.read_text(encoding='utf8')
            functions=re.findall(r'(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+(\w+)',source)
            text+=f'| `{file.relative_to(base).as_posix()}` | {", ".join(functions) or "표시/route"} |\n'
path.write_text(text,encoding='utf8')
