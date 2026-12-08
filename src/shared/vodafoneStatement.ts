export type StatementItem = {
  id: string;
  customerId: string;
  customerName: string;
  date: string;
  type: string;
  amountUnits: number;
  status: string;
  reference: string;
  description: string;
  actorName: string;
  balanceUnits: number | null;
};
export type StatementPage = {
  items: StatementItem[];
  nextCursor: string | null;
  balanceUnits: number | null;
};
