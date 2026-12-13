export type VodafoneRequest = {
  id: string;
  kind: 'transfer' | 'payment';
  status: 'pending' | 'executing' | 'completed' | 'cancelled' | 'rejected';
  phone: string;
  lydUnits: number;
  egpUnits: number | null;
  rateMicros: number | null;
  note: string;
  reason: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  hasProof: boolean;
  canEdit: boolean;
  ledgerTransactionId: string | null;
  senderPhone: string;
  providerInvoice?: string | null;
  providerState?: string | null;
  providerMessage?: string;
  providerAmountMismatch?: { executedEgp: number; executedLyd: number };
  dispatchState?: string | null;
  customerName?: string;
  userName?: string;
};
export type VodafoneReceipt = {
  senders?: { phone: string; amountEgp: number }[];
  id: string;
  status: 'completed' | 'cancelled';
  recipientPhone: string;
  amountEgp: number;
  amountLyd: number;
  senderPhone: string | null;
  completedAt: string;
  reason: string;
};
export type VodafoneExecutorPayload = {
  externalReference: string;
  idempotencyKey: string;
  recipientPhone: string;
  amountEgp: string;
  currency: 'EGP';
};
export type VodafoneProfile = {
  status: 'pending' | 'active' | 'disabled';
  customerName: string | null;
  balanceUnits: number | null;
  customerVersion: number | null;
  rateMicros: number | null;
  rateVersion: number;
  rateQuote: string;
};
export const VF_REASONS = [
  'الرقم غير مسجل بمحفظة',
  'الرقم غير صحيح',
  'المحفظة بلغت الحد المسموح',
  'توجد مشكلة في المحفظة',
  'الشبكة غير متاحة؛ يُرجى المحاولة لاحقًا',
  'سبب آخر',
] as const;
