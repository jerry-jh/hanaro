import type { Activity } from "./model.ts";

// These are display translations of server codes, not a new selector decoder.
const reasons: Record<string, string> = {
  FORBIDDEN_ROLE: "처리 권한이 없습니다.",
  ROLE_FORBIDDEN: "처리 권한이 없습니다.",
  BUILDING_FORBIDDEN: "이 건물의 처리 권한이 없습니다.",
  DUPLICATE_VOTE: "이미 투표한 안건입니다.",
  VOTES_ALREADY_CAST: "이미 개별 투표가 진행된 안건입니다.",
  VOTING_CLOSED: "투표 기간이 종료되었습니다.",
  PROPOSAL_CLOSED: "종료된 안건입니다.",
  PROPOSAL_MISSING: "안건을 찾을 수 없습니다.",
  SCOPE_NOT_ALLOWED: "지원금의 허용 용도와 맞지 않습니다.",
  INSUFFICIENT_VOUCHER_BALANCE: "사용할 수 있는 지원금이 부족합니다.",
  INSUFFICIENT_BALANCE: "사용할 수 있는 잔액이 부족합니다.",
  UNREGISTERED_RECIPIENT: "등록된 지급 대상이 아닙니다.",
  MONTHLY_LIMIT: "월 지급 한도를 초과했습니다.",
  SERVICE_INCOMPLETE: "용역 완료 확인이 필요합니다.",
  APPROVALS_MISSING: "지급에 필요한 승인이 부족합니다.",
  ALREADY_PAID: "이미 지급된 요청입니다.",
  VOUCHER_EXPIRED: "지원금 사용 기한이 지났습니다.",
  MINIMUM_OPEN_SPACES_NOT_MET: "최소 개방 주차 면수를 충족하지 못했습니다.",
  CAPACITY_REDUCED: "개방 주차 면수가 줄었습니다.",
  USAGE_BELOW_THRESHOLD: "기준 이용률을 충족하지 못했습니다.",
  COMMITMENT_MISSING: "개방 약정이 확인되지 않았습니다.",
  MANUAL_REVIEW: "추가 검토가 필요합니다.",
  CLAIM_NOT_APPROVED: "지원금 청구 승인이 필요합니다.",
  ALREADY_ISSUED: "이미 수령한 지원금입니다.",
  BUDGET_EXCEEDED: "지원금 예산이 부족합니다.",
  NOT_EXPIRED: "아직 지원금 반납 시점이 아닙니다.",
  EMPTY_VOUCHER_BALANCE: "반납할 지원금이 없습니다.",
  CHAIN_WRITES_DISABLED: "현재 제출할 수 없습니다.",
  NONCE_CONFLICT: "다른 거래가 같은 nonce를 사용해 제출에 실패했습니다.",
};

export function reasonMessage(code?: string | null, name?: string | null): string {
  for (const value of [code, name]) {
    if (!value) continue;
    const key=value.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toUpperCase();
    if (reasons[key]) return reasons[key];
  }
  return "처리 사유를 확인해 주세요.";
}

export function explorerTransactionUrl(chainId: number, hash: string | null): string | null {
  return chainId===91342 && hash && /^0x[\da-f]{64}$/i.test(hash)
    ? `https://sepolia-explorer.giwa.io/tx/${hash}` : null;
}

export function receiptRows(entry: Activity): [string,string][] {
  const rows: [string,string][]=[];
  if (entry.reason_code) rows.push(["처리 사유",reasonMessage(entry.reason_code)]);
  if (entry.stage==="precheck" || entry.job_status==="PRECHECK_FAILED") rows.push(["처리 단계","사전 점검"]);
  if (entry.receipt) {
    rows.push(["거래 실행",entry.receipt.status===1?"성공":"실패"]);
    if (entry.receipt.block_number!==undefined) rows.push(["블록 번호",String(entry.receipt.block_number)]);
    if (entry.receipt.confirmations!==undefined) rows.push(["확인 블록 수",String(entry.receipt.confirmations)]);
  }
  return rows;
}

export function scopeName(value: string): string {
  let decoded=value;
  if (/^0x[\da-f]{64}$/i.test(value)) decoded=new TextDecoder().decode(new Uint8Array(value.slice(2).match(/../g)!.map(byte=>parseInt(byte,16)))).replace(/\0+$/,"");
  const names: Record<string,string>={building:"건물 공용 공간","parking-maintenance":"주차장 유지보수","parking-lighting":"주차장 조명"};
  return names[decoded]??decoded;
}
