export type MimoBoletoInput = {
  type: 'receivable' | 'payable';
  description: string;
  amountCents: number;
  dueDate: Date;
  notes: string;
  accountId: string;
  costCenterId: string;
  contactName: string;
  paymentMethod: 'pix' | 'boleto' | 'transfer' | 'cash' | 'card' | 'other';
};

const paymentMethods = ['pix', 'boleto', 'transfer', 'cash', 'card', 'other'] as const;

// A captura pela Muse do cliente cria "a pagar" por padrão (boleto de
// fornecedor), mas aceita "a receber" quando o cliente fotografa um boleto
// que ele emitiu para um cliente dele. Aliases em português são aceitos
// porque quem monta o payload é uma IA conversando em pt-BR.
function parseType(value: unknown): 'receivable' | 'payable' {
  if (value === undefined || value === null || value === '') return 'payable';
  if (value === 'payable' || value === 'a_pagar') return 'payable';
  if (value === 'receivable' || value === 'a_receber') return 'receivable';
  throw new RangeError('Informe type como "payable" (a pagar) ou "receivable" (a receber).');
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function parseMimoBoletoInput(body: Record<string, unknown>): MimoBoletoInput {
  const description = text(body.description);
  const amountCents =
    typeof body.amountCents === 'number'
      ? body.amountCents
      : typeof body.amount === 'number'
        ? Math.round(body.amount * 100)
        : Number.NaN;
  const dueDateText = typeof body.dueDate === 'string' ? body.dueDate : '';
  const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(dueDateText)
    ? new Date(`${dueDateText}T00:00:00.000Z`)
    : new Date(Number.NaN);
  const validDate =
    !Number.isNaN(dueDate.getTime()) &&
    dueDate.toISOString().slice(0, 10) === dueDateText;

  if (!description || !Number.isSafeInteger(amountCents) || amountCents <= 0 || !validDate) {
    throw new RangeError('Informe descrição, valor e vencimento (AAAA-MM-DD) válidos.');
  }

  const paymentMethod = paymentMethods.includes(
    body.paymentMethod as (typeof paymentMethods)[number],
  )
    ? (body.paymentMethod as MimoBoletoInput['paymentMethod'])
    : 'boleto';

  return {
    type: parseType(body.type),
    description,
    amountCents,
    dueDate,
    notes: text(body.notes),
    accountId: text(body.accountId),
    costCenterId: text(body.costCenterId),
    contactName: text(body.contactName),
    paymentMethod,
  };
}

// Mesmo critério de duplicidade do cadastro manual: mesma conta, tipo,
// descrição, valor e vencimento. Reenviar o mesmo boleto não duplica.
export function mimoBoletoDuplicateFilter(ownerId: string, input: MimoBoletoInput) {
  return {
    ownerId,
    type: input.type,
    description: input.description,
    amountCents: input.amountCents,
    dueDate: input.dueDate,
  };
}
