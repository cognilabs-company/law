import { STATUS_LABEL, type DueState, type ExpenseStatus } from "./model";

export function StatusPill({ status, due }: { status: ExpenseStatus; due: DueState }) {
  const late = due === "overdue";
  const tone = late ? "late" : status;
  return <span className={`xd-pill xd-pill--${tone}`}>{late ? "Muddati o'tgan" : STATUS_LABEL[status]}</span>;
}
