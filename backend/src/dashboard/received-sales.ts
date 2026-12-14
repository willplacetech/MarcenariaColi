export type ReceivedSalesTransaction = {
  type: string;
  status: string;
  amountCents: number;
  paidAt?: Date | string | null;
};

export type ReceivedSalesSummary = {
  // Recebido dentro do período selecionado no dashboard.
  periodCents: number;
  // Recebido nos últimos 30/60/90 dias (janelas móveis até `trailingEnd`).
  days30Cents: number;
  days60Cents: number;
  days90Cents: number;
};

// "Vendas" no dashboard é o que efetivamente entrou: lançamentos a
// receber já baixados (status 'paid'), somados pela data da baixa
// (paidAt). A parte do orçamento/venda ainda em aberto não entra aqui;
// ela continua aparecendo no card "A Receber". Antes, o total somava
// Sale.totalCents das vendas faturadas, ou seja, o valor cheio do
// orçamento mesmo com saldo pendente.
export function summarizeReceivedSales(
  transactions: readonly ReceivedSalesTransaction[],
  period: { from: Date; to: Date },
  trailing: { start30: Date; start60: Date; start90: Date; end: Date },
): ReceivedSalesSummary {
  const summary: ReceivedSalesSummary = {
    periodCents: 0,
    days30Cents: 0,
    days60Cents: 0,
    days90Cents: 0,
  };
  for (const transaction of transactions) {
    if (transaction.type !== 'receivable' || transaction.status !== 'paid') {
      continue;
    }
    if (!transaction.paidAt) continue;
    const paidAt = new Date(transaction.paidAt).getTime();
    if (Number.isNaN(paidAt)) continue;
    if (paidAt >= period.from.getTime() && paidAt <= period.to.getTime()) {
      summary.periodCents += transaction.amountCents;
    }
    if (paidAt <= trailing.end.getTime()) {
      if (paidAt >= trailing.start30.getTime()) {
        summary.days30Cents += transaction.amountCents;
      }
      if (paidAt >= trailing.start60.getTime()) {
        summary.days60Cents += transaction.amountCents;
      }
      if (paidAt >= trailing.start90.getTime()) {
        summary.days90Cents += transaction.amountCents;
      }
    }
  }
  return summary;
}
