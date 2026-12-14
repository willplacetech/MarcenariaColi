export type SaleSettlement = {
  // Soma dos lançamentos da venda ainda em aberto (a receber).
  openBalanceCents: number;
  // Soma dos lançamentos da venda já baixados (recebidos).
  receivedCents: number;
  // Venda faturada sem nenhum lançamento em aberto e com recebimento.
  // É derivado dos lançamentos: não altera o status gravado da venda.
  settled: boolean;
};

export function summarizeSaleSettlement(
  saleStatus: string,
  transactions: readonly { amountCents: number; status: string }[],
): SaleSettlement {
  let openBalanceCents = 0;
  let receivedCents = 0;
  for (const transaction of transactions) {
    if (transaction.status === 'open') openBalanceCents += transaction.amountCents;
    else if (transaction.status === 'paid') receivedCents += transaction.amountCents;
  }
  return {
    openBalanceCents,
    receivedCents,
    settled:
      saleStatus === 'billed' &&
      transactions.length > 0 &&
      openBalanceCents === 0 &&
      receivedCents > 0,
  };
}

// Padronização retroativa (regra 50% à vista): identifica o lançamento
// de entrada gerado no faturamento de uma venda.
export function isSaleEntryTransaction(description: string): boolean {
  return /^Entrada 50% venda #\d+ - /.test(description);
}

export function legacyEntryPaidAt(
  billedAt: Date | undefined,
  dueDate: Date,
): Date {
  return billedAt ?? dueDate;
}
