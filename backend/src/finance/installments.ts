export interface Installment {
  amountCents: number;
  dueDate: Date;
}

export interface SalePaymentSplit {
  downPaymentCents: number;
  balanceDueCents: number;
}

export function splitSalePayment(totalCents: number): SalePaymentSplit {
  if (!Number.isSafeInteger(totalCents) || totalCents < 2) {
    throw new RangeError('O total da venda deve ser de pelo menos dois centavos para dividir a entrada e o saldo.');
  }

  const downPaymentCents = Math.round(totalCents / 2);
  return {
    downPaymentCents,
    balanceDueCents: totalCents - downPaymentCents,
  };
}

export function createInstallments(amountCents: number, count: number, firstDueDate: Date): Installment[] {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new RangeError('O valor parcelado deve ser um inteiro positivo em centavos.');
  }
  if (!Number.isInteger(count) || count < 1 || count > 120) {
    throw new RangeError('A quantidade de parcelas deve estar entre 1 e 120.');
  }
  if (Number.isNaN(firstDueDate.getTime())) {
    throw new RangeError('A data da primeira parcela é inválida.');
  }

  const baseAmount = Math.floor(amountCents / count);
  const remainder = amountCents % count;
  const year = firstDueDate.getUTCFullYear();
  const month = firstDueDate.getUTCMonth();
  const day = firstDueDate.getUTCDate();

  return Array.from({ length: count }, (_, index) => {
    const targetMonth = month + index;
    const targetYear = year + Math.floor(targetMonth / 12);
    const normalizedMonth = targetMonth % 12;
    const lastDay = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();

    return {
      amountCents: baseAmount + (index < remainder ? 1 : 0),
      dueDate: new Date(Date.UTC(targetYear, normalizedMonth, Math.min(day, lastDay))),
    };
  });
}

export function createRecurringInstallments(
  amountCents: number,
  count: number,
  firstDueDate: Date,
  recurrence: 'monthly' | 'yearly',
): Installment[] {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new RangeError('O valor recorrente deve ser um inteiro positivo em centavos.');
  }
  if (count < 1 || count > 120) {
    throw new RangeError('A quantidade de lançamentos recorrentes deve estar entre 1 e 120.');
  }
  if (Number.isNaN(firstDueDate.getTime())) {
    throw new RangeError('A data da primeira parcela é inválida.');
  }

  const installments = Array.from({ length: count }, (_, index) => {
    if (recurrence === 'monthly') {
      const monthly = createInstallments(amountCents, 1, firstDueDate)[0];
      const firstYear = firstDueDate.getUTCFullYear();
      const firstMonth = firstDueDate.getUTCMonth();
      const firstDay = firstDueDate.getUTCDate();
      const targetMonth = firstMonth + index;
      const targetYear = firstYear + Math.floor(targetMonth / 12);
      const normalizedMonth = targetMonth % 12;
      const lastDay = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();
      return {
        amountCents: monthly.amountCents,
        dueDate: new Date(Date.UTC(targetYear, normalizedMonth, Math.min(firstDay, lastDay))),
      };
    }

    const year = firstDueDate.getUTCFullYear() + index;
    const month = firstDueDate.getUTCMonth();
    const day = firstDueDate.getUTCDate();
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    return {
      amountCents,
      dueDate: new Date(Date.UTC(year, month, Math.min(day, lastDay))),
    };
  });

  return installments;
}
