"use client";

import { useEffect, useState } from "react";
import { bankName, buildingLabel } from "../../../../../shared/deployment";
import { Card, Empty, Source, Tx } from "@/components/common";
import { PaymentRetry } from "@/components/PaymentRetry";
import { getSupportOutcomes, type ProgramId, type SupportOutcomes as Outcomes } from "@/lib/api";
import { PROGRAM_LABEL, programKey, reasonLabel, won } from "@/lib/labels";
import { useDeployment } from "@/lib/use-deployment";
import { useApiMode } from "@/lib/use-api-mode";

const statusLabels = {
  unallocated: "미배정",
  rejected: "지급 거부",
  paid: "지급",
  allocated: "배정",
  pending: "처리 중",
};

export default function SupportOutcomes({ program }: { program?: ProgramId }) {
  const mode = useApiMode();
  const { deployment } = useDeployment();
  const [data, setData] = useState<Outcomes>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (mode !== "http") return;
    let active = true;
    getSupportOutcomes().then(result => {
      if (active) setData(result);
    }).catch(() => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [mode]);
  if (mode !== "http") return null;

  const rows = data?.items.filter(item => program === undefined || item.program === program) ?? [];
  const treasury = bankName("bankA", deployment?.banks ?? []);
  return (
    <Card title="건물별 지원금 결과" sub={<Source kind="chain" />}>
      <div className="px-5 py-3">
        {program !== 1 && <p>개방지원예산 → 미추홀구청 → {treasury} 구금고 → 건물 지갑 → 업체</p>}
        {program !== 0 && <p>주차장특별회계 → 미추홀구청 → {treasury} 구금고 → 건물 지갑 → 업체</p>}
      </div>
      {!data ? <Empty>{failed ? "지원금 결과를 불러올 수 없습니다." : "지원금 결과 조회 중"}</Empty> : (
        <table>
          <thead><tr><th>건물 지갑</th><th>재원</th><th>개방·이용 실적</th><th>결과</th><th className="n">배정</th><th className="n">지급</th><th>수취 업체</th><th>증빙</th></tr></thead>
          <tbody>
            {rows.map(item => {
              const building = deployment?.buildings.find(building => building.id === item.building_id);
              const vendor = deployment?.vendors.find(vendor => vendor.address.toLowerCase() === item.recipient?.toLowerCase());
              const recipientName = vendor?.name ?? (item.status === "rejected" ? "미등록 업체" : item.recipient ? "수취 업체" : null);
              const retry = item.retry_evidence;
              const key = `${item.building_id}:${item.program}`;
              return (
                <tr key={key} data-deck8-outcome={key} data-amount={item.allocated_amount} data-outcome={item.status} data-paid-amount={item.paid_amount}>
                  <td>{building && deployment ? buildingLabel(building, deployment.banks) : item.building_id}</td>
                  <td>{PROGRAM_LABEL[programKey(item.program)]}</td>
                  <td>{item.program === 0 ? (item.second > 0 ? "개방 확인" : "개방 확인 없음") : `판매 ${item.first}/${item.second}`}</td>
                  <td><b>{statusLabels[item.status]}</b>{item.reason && <span className="sub">{reasonLabel(item.reason)}</span>}</td>
                  <td className="n">{won(item.allocated_amount)}원</td>
                  <td className="n">{won(item.paid_amount)}원</td>
                  <td>{recipientName ?? "—"}{item.recipient_bank && <span className="sub">{bankName(item.recipient_bank, deployment?.banks ?? [])}</span>}</td>
                  <td>
                    {retry && <PaymentRetry retry={retry} />}
                    {item.tx_hash !== retry?.succeeded.tx_hash && (
                      <>
                        {item.tx_hash && <Tx hash={item.tx_hash} />}
                        {item.block !== null && <span className="sub">블록 #{won(item.block)}</span>}
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {data && !rows.length && <Empty>등록된 실적 없음</Empty>}
    </Card>
  );
}
