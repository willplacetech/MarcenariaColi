export interface Installment {
  amountCents: number;
  dueDate: Date;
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
