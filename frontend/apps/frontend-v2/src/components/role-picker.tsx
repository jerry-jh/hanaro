import { PLATFORM_NAME } from "../../../../shared/deployment";
import { Icon } from "./icons";

export type ResidentId = "102" | "103" | "104";
export function RolePicker({ resident, onChange }: {
  resident: ResidentId;
  onChange?: (resident: ResidentId) => void;
}) {
  return <div className="role-picker">
    <Icon name="person" size={17} />
    <select aria-label="역할 선택" value={resident} onChange={(event) => onChange?.(event.target.value as ResidentId)}>
      <optgroup label="주민"><option disabled value="101">101호 (대표)</option><option value="102">102호</option><option value="103">103호</option><option value="104">104호</option></optgroup>
      <optgroup label="운영"><option disabled value="platform">{PLATFORM_NAME}</option>{["구청", "업체"].map((role) => <option key={role} disabled value={role}>{role}</option>)}</optgroup>
    </select>
    <Icon name="down" size={16} />
  </div>;
}
