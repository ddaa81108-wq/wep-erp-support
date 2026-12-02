import { PURCHASE_TYPES } from './purchaseEditorModel.ts';
import type { PurchaseEntry } from '../../api.ts';
export type PurchaseTypeOption = { code: string; label: string };
export function purchaseTypeOptions(entries: readonly PurchaseEntry[]): PurchaseTypeOption[] {
  const fixed = PURCHASE_TYPES.map(([code, label]) => ({
    code,
    label: code === 'vodafone_cash' ? 'فودافون كاش' : label,
  }));
  const labels = new Set(fixed.map((item) => item.label));
  const custom: PurchaseTypeOption[] = [];
  for (const entry of [...entries].reverse()) {
    if (entry.itemCode !== 'custom' || labels.has(entry.itemLabel)) continue;
    labels.add(entry.itemLabel);
    custom.push({ code: 'custom', label: entry.itemLabel });
    if (custom.length >= 30) break;
  }
  return [...fixed, ...custom];
}
