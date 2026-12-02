export type PersonalExpenseInput = {
  requestId: string;
  occurredAt: string;
  reason: string;
  egp?: string;
  lyd?: string;
  rate: string;
  expectedVersion?: number;
};
export type PersonalExpense = {
  id: string;
  occurredAt: string;
  reason: string;
  egpMinor: number;
  lydMinor: number;
  rateMicros: number;
  sourceCurrency?: 'LYD';
  version: number;
  runningEgpMinor: number;
  runningLydMinor: number;
};
export type PersonalDocument = {
  id: string;
  entryId: string | null;
  name: string;
  mime: string;
  size: number;
  createdAt: string;
};
export type PersonalMonth = {
  month: string;
  egpMinor: number;
  lydMinor: number;
  closingEgpMinor: number;
  closingLydMinor: number;
  differenceEgpMinor: number | null;
  differenceLydMinor: number | null;
};
export type PersonalSnapshot = {
  entries: PersonalExpense[];
  documents: PersonalDocument[];
  months: PersonalMonth[];
  totalEgpMinor: number;
  totalLydMinor: number;
  backupReady: boolean;
};
