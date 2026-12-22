"""Project saved local EVM evidence into a small frontend-only verification snapshot.

No RPC, DB, deployment, raw audit data, identities, addresses or TX hashes are used
by the frontend. Verify the recorded inputs against the historical contracts tree.
"""
from pathlib import Path
import hashlib
import json
import subprocess
from collections import Counter

ROOT=Path(__file__).resolve().parents[1]
SOURCE=ROOT/'backend/docs/verification/phase5_voucher_evm_evidence.json'
CONTRACT_REVISION='b357a98053e24856329a8d7096a6441952624d4d'
evidence=json.loads(SOURCE.read_text(encoding='utf8'))
for source_path,digest in evidence['contract_files_preserved'].items():
    historical_path=source_path.removeprefix('contracts-main/')
    content=subprocess.check_output(
        ['git', '-C', str(ROOT), 'show', f'{CONTRACT_REVISION}:{historical_path}']
    )
    if hashlib.sha256(content).hexdigest()!=digest:
        raise ValueError(f'Contract input does not match the saved verification: {historical_path}')

fixture=evidence['fixtures']['full']
voucher=fixture['voucher']
ledger=voucher['public_ledger']
assert ledger['chain_id']==91342 and ledger['activity']['audience']=='public'
entries=ledger['activity']['entries']
funds={'parking_revenue','operating_voucher','incentive_voucher'}
balances={b['fund']:b['amount'] for b in ledger['balances']}
assert set(balances)==funds
assert all(b['source']=='chain' and b['unit']=='KRW' for b in ledger['balances'])
confirmed=[e for e in entries if e['proof_status']=='confirmed' and e.get('receipt',{}).get('status')==1]
movements=[]
route={'cleaning':('bankH','bankB'),'painting':('bankA','bankC'),'lighting':('bankA','bankD')}
for entry in sorted(confirmed,key=lambda e:e.get('block_number') or 0):
    if entry['effect'] not in {'deposit','issue','payment','return','budget_return'}:continue
    item={k:entry.get(k) for k in ['action','effect','purpose','amount','program','block_number']}
    item['funds']=[{'fund':f['fund'],'amount':f['amount']} for f in entry['funds']]
    item['receiptStatus']=entry['receipt']['status']
    item['proofStatus']=entry['proof_status']
    item['source']=entry['source']
    if entry['effect']=='payment':
        item['fromBank'],item['toBank']=route[entry['purpose']]
    movements.append(item)

payments=[m for m in movements if m['effect']=='payment']
assert len(payments)==3
assert {p['purpose']:p['amount'] for p in payments}=={'cleaning':80000,'painting':100000,'lighting':20000}
converted=sum(m['amount'] for m in movements if m['effect']=='deposit')
assert converted-80000==balances['parking_revenue']
for program,fund in [(0,'operating_voucher'),(1,'incentive_voucher')]:
    issued=sum(m['amount'] for m in movements if m['effect']=='issue' and m['program']==program)
    spent=sum(f['amount'] for p in payments for f in p['funds'] if f['fund']==fund)
    returned=sum(m['amount'] for m in movements if m['effect']=='return' and m['program']==program)
    assert issued-spent-returned==balances[fund]

failures=[{'action':c['action'],'code':c['code'],'jobStatus':c['status'],'assetsUnchanged':c['assets_unchanged']} for c in voucher['checks']]
reverted=voucher['actual_reverted_job']
failures.append({'action':reverted['job']['action'],'code':reverted['job']['error_code'],'jobStatus':reverted['job']['status'],'receiptStatus':reverted['job']['receipt_status'],'assetsUnchanged':reverted['assets_unchanged'],'businessStatus':reverted['chain']['chain_status']})
assert all(f['assetsUnchanged'] for f in failures)
assert reverted['job']['status']=='REVERTED' and reverted['job']['receipt_status']==0

policy=fixture['policy']['active_policy']
assert policy['decision_method']=='representative_reported_agreement' and policy['votes']==0
claims=[{'program':c['program'],'amount':c['issued_amount'],'businessStatus':c['status']} for c in voucher['issued_claims']]
assert all(c['businessStatus']=='Issued' for c in claims)
job_counts=dict(Counter(j['status'] for j in fixture['persisted_jobs']))
assert job_counts==fixture['terminal_counts']
snapshot={
    'source':'saved_local_evm_verification',
    'verifiedAt':evidence['date_kst'],
    'environment':'FastAPI → nonfork Anvil → receipt → local PostgreSQL',
    'network':'local Anvil', 'chainId':ledger['chain_id'],
    'blockNumber':ledger['block_number'], 'eventWindow':ledger['activity']['event_window'],
    'artifact':SOURCE.relative_to(ROOT).as_posix(),
    'artifactSha256':hashlib.sha256(SOURCE.read_bytes()).hexdigest(),
    'contractFilesMatched':len(evidence['contract_files_preserved']),
    'suites':[{'name':label,**{k:evidence[key].get(k,0) for k in ['passed','failed','skipped']}} for label,key in [('Foundry','foundry'),('Contract Python kit','contract_python_kit'),('Backend Python','python'),('Local PostgreSQL','postgres')]],
    'balances':balances,'movements':movements,'claims':claims,'jobCounts':job_counts,
    'agreement':{'method':policy['decision_method'],'yesCount':policy['yes_count'],'ownerCount':fixture['policy']['owner_count'],'individualVotesRecorded':policy['votes']},
    'failures':failures,
    'reviews':[{'fixture':key,'businessStatus':evidence['fixtures'][key]['voucher']['review']['chain']['status']} for key in ['hold','reject']],
    'giwaWritesVerified':False,
}
output='// Generated from saved evidence by tools/generate_contract_results.py.\nexport const contractResults = '+json.dumps(snapshot,ensure_ascii=False,indent=2)+' as const;\n'
destination=ROOT/'frontend/apps/console/src/lib/contract-results.ts'
destination.write_text(output,encoding='utf8')
print(json.dumps({'contractFilesMatched':snapshot['contractFilesMatched'],'movements':len(movements),'failureChecks':len(failures),'balances':balances}))
