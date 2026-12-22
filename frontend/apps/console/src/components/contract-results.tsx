import { AGREEMENT_FINALIZED, bankName } from "../../../../shared/deployment";
import { contractResults as result } from "@/lib/contract-results";
import { Card,Kpi } from "./common";

const funds:Record<string,string>={parking_revenue:"주차수익",operating_voucher:"운영보전금",incentive_voucher:"인센티브",unallocated_budget_0:"구청 미배정 운영 예산",unallocated_budget_1:"구청 미배정 인센티브 예산"};
const purpose:Record<string,string>={cleaning:"청소비",painting:"도색비",lighting:"조명비"};
const action:Record<string,string>={convert_settlement:"주차수익 전환",issue_claim:"지원금 발행",execute_payment:"지급 실행",return_expired:"건물 잔여 지원금 반납",return_budget_expired:"구청 미배정 예산 반납",enroll:"건물 등록",submit_record:"실적 제출",request_payment:"지급 요청"};
const bank = (value: string) => bankName(value, []);
const money=(value:number)=>value.toLocaleString("ko-KR")+"원";
export function ContractResults() {
  return <div className="flex flex-col gap-4" aria-label="저장된 컨트랙트 검증 결과">
    <Card title="컨트랙트 검증 결과" sub={<span className="code">저장된 로컬 Anvil 검증 · {result.verifiedAt}</span>}>
      <div className="p-5"><p>이전 다섯 은행 배포의 검증 기록</p><p>{result.environment}</p><p className="sub">출처: {result.source} · chain {result.chainId} · Anvil block {result.blockNumber} · 컨트랙트·ABI 등 입력 파일 {result.contractFilesMatched}개 해시 일치</p></div>
    </Card>
    <section className="kpis">{result.suites.map(s=><Kpi key={s.name} label={s.name} value={s.passed} unit="통과"><div className="s">실패 {s.failed} · 생략 {s.skipped}</div></Kpi>)}</section>
    <section className="kpis">{Object.entries(result.balances).map(([fund,amount])=><Kpi key={fund} label={`${funds[fund]} · 검증 후 건물 잔액`} value={amount.toLocaleString("ko-KR")} unit="원"><div className="s">저장된 Anvil 결과 · 운영 현재값 아님</div></Kpi>)}</section>
    <Card title="검증된 자금 흐름" sub={<span className="code">receipt status=1 · proof=confirmed</span>}>
      <table><thead><tr><th>업무</th><th>은행 경로</th><th>재원</th><th className="n">금액</th><th>검증</th><th className="n">Anvil 블록</th></tr></thead><tbody>{result.movements.map((m,index)=><tr key={index}>
        <td>{m.purpose ? purpose[m.purpose] : action[m.action]}</td>
        <td>{"fromBank" in m ? `${bank(m.fromBank)} → ${bank(m.toBank)}` : m.effect==="deposit" ? "건물 지갑" : m.effect==="issue" ? "구금고 → 건물" : m.effect==="budget_return" ? "미배정 예산 → 구청" : "건물 → 구청"}</td>
        <td>{m.funds.filter(f=>f.amount>0).map(f=>funds[f.fund]??f.fund).join(" · ")}</td><td className="n"><b>{money(m.amount)}</b></td><td><span className="st ok">영수증·이벤트 확인</span></td><td className="n">{m.block_number}</td>
      </tr>)}</tbody></table>
      <p className="sub p-5">기록된 이벤트 조회창 {result.eventWindow.from_block}–{result.eventWindow.to_block} · 전체 이력을 뜻하지 않습니다. 구청 미배정 예산 반납은 건물 자금 반납과 별도입니다.</p>
    </Card>
    <section className="kpis">
      <Kpi label="거래 확정 요청" value={result.jobCounts.CONFIRMED} unit="건"><div className="s">CONFIRMED · 개별 업무 상태와 구분</div></Kpi>
      <Kpi label="예상된 사전 거부" value={result.jobCounts.PRECHECK_FAILED} unit="건"><div className="s">PRECHECK_FAILED · 단위 테스트 실패 수 아님</div></Kpi>
      <Kpi label="실제 되돌림 거래" value={result.jobCounts.REVERTED} unit="건"><div className="s">REVERTED · receipt status=0</div></Kpi>
    </section>
    <Card title="업무 상태·주민 합의"><div className="p-5">
      <p>운영보전금 {money(result.claims[0].amount)} · {result.claims[0].businessStatus} / 인센티브 {money(result.claims[1].amount)} · {result.claims[1].businessStatus}</p>
      <p>별도 심사 fixture: {result.reviews.map(r=>r.businessStatus).join(" / ")}</p>
      <p>{AGREEMENT_FINALIZED} · 찬성 집계 {result.agreement.yesCount} / {result.agreement.ownerCount}세대 · 개별 온체인 투표 기록 {result.agreement.individualVotesRecorded}건</p>
      <p className="sub">대표가 보고한 합의 집계입니다. 개별 반대·미투표 내역은 생성하지 않습니다.</p>
    </div></Card>
    <Card title="거부·롤백 검증"><table><thead><tr><th>업무</th><th>사유 코드</th><th>요청 상태</th><th>자금</th><th>업무 상태</th></tr></thead><tbody>{result.failures.map((f,index)=><tr key={index}><td>{action[f.action]??f.action}</td><td className="mono">{f.code}</td><td>{f.jobStatus}</td><td>{f.assetsUnchanged?"변동 없음":"확인 필요"}</td><td>{"businessStatus" in f?`${f.businessStatus} · 지급 미완료`:"—"}</td></tr>)}</tbody></table></Card>
    <Card title="검증 출처"><div className="p-5"><p className="mono">{result.artifact}</p><p className="sub break-all">SHA-256: {result.artifactSha256}</p><p>2026-11-20에 저장된 검증 증거를 프론트 표시용으로 추출했습니다. 이 화면은 거래 제출·요청 상태 확인을 실행하지 않습니다.</p></div></Card>
  </div>;
}
