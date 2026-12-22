"""Local verification only. No Railway mutations, deployment or contract execution."""
import json
import os
from pathlib import Path
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

root=Path(__file__).resolve().parents[1]
out=root/'docs/verification'
out.mkdir(parents=True,exist_ok=True)

def check(target):
    mobile=target=='mobile'
    folder=root/('frontend-resident/apps/frontend-v2' if mobile else 'frontend-district/apps/console')
    env=os.environ.copy()
    env['NEXT_TELEMETRY_DISABLED']='1'
    # The host currently has 22.17; the repository requires >=22.18.
    # Explicitly enable TS stripping for original mobile test scripts on this host.
    env['NODE_OPTIONS']='--experimental-strip-types'
    if not mobile:
        env['NEXT_PUBLIC_HANARO_MODE']='real'
        env['NEXT_PUBLIC_API_BASE_URL']='https://hanaro-api-production.up.railway.app'
    results=[]
    for script in ['typecheck','lint','test','build']:
        result=subprocess.run(['npm.cmd','run',script],cwd=folder,env=env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,encoding='utf8',errors='replace')
        (out/f'{target}-{script}.log').write_text(result.stdout,encoding='utf8')
        results.append({'script':script,'exit_code':result.returncode,'log':f'{target}-{script}.log'})
    return {'project':target,'results':results,'build_mode':'unchanged mobile default / explicit browser mode' if mobile else 'real'}

if __name__=='__main__':
    targets=sys.argv[1:] or ['mobile','pc']
    if any(target not in {'mobile','pc'} for target in targets):
        raise SystemExit('Targets must be mobile or pc')
    with ThreadPoolExecutor(max_workers=2) as executor:
        results=list(executor.map(check,targets))
    summary=out/'local-checks.json'
    if summary.exists():
        old=json.loads(summary.read_text(encoding='utf8'))
        results=[p for p in old['results'] if p['project'] not in targets]+results
    (out/'local-checks.json').write_text(json.dumps({'node':subprocess.check_output(['node','--version'],text=True).strip(),'results':results},indent=2),encoding='utf8')
    print(json.dumps(results))
    raise SystemExit(any(item['exit_code'] for project in results for item in project['results']))
