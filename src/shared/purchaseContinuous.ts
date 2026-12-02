export type PurchaseFlowSummary = {
  count: number;
  resultUnits: number;
  paidUnits: number;
  netChangeUnits: number;
  egpValueUnits: number;
  vodafoneValueUnits: number;
  vodafoneConsumedUnits: number;
};
export type PurchaseContinuousSummary = {
  date: string;
  openingDebtUnits: number;
  openingVodafoneUnits: number;
  periods: Record<'today' | 'month' | 'all', PurchaseFlowSummary>;
};
