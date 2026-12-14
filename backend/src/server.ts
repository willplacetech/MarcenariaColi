import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import crypto from 'node:crypto';
import { User } from './models/User.js';
import { Customer } from './models/Customer.js';
import { CompanySettings } from './models/CompanySettings.js';
import { Quote, type QuoteDocument } from './models/Quote.js';
import { Appointment } from './models/Appointment.js';
import {
  parseAppointmentInput,
  parseDateRange,
} from './appointments/validation.js';
import {
  buildForecastSeries,
  type ForecastAggregateRow,
} from './dashboard/forecast.js';
import {
  buildMonthlyCashFlowSeries,
  type MonthlyCashFlowAggregateRow,
} from './dashboard/monthly-cash-flow.js';
import {
  createInstallments,
  createRecurringInstallments,
  splitSalePayment,
} from './finance/installments.js';
import {
  BOLETO_PROMPT,
  createBoletoFileDataUrl,
  createBoletoInputContent,
  createGeminiBoletoRequest,
  MAX_BOLETO_FILE_SIZE_BYTES,
  parseGeminiBoletoResponse,
  parseOpenAiBoletoResponse,
  type ParsedBoleto,
} from './finance/boleto-input.js';
import {
  mimoBoletoDuplicateFilter,
  parseMimoBoletoInput,
} from './finance/mimo-boleto-input.js';
import { parseTransactionUpdateInput } from './finance/transaction-input.js';
import { Sale } from './models/Sale.js';
import { Transaction } from './models/Transaction.js';
import { AccountPlan } from './models/AccountPlan.js';
import { CostCenter } from './models/CostCenter.js';
import { requireAuth } from './middleware/auth.js';
import { resolveOwnerId } from './utils/owner.js';
import {
  isSaleEntryTransaction,
  legacyEntryPaidAt,
  summarizeSaleSettlement,
} from './sales/settlement.js';

type TransactionTotalsRow = { _id: 'receivable' | 'payable'; total: number };
type ProjectionTotalsRow = {
  _id: null;
  days30: number;
  days60: number;
  days90: number;
};
type ProjectionTransactionRow = {
  _id: 'receivable' | 'payable';
  days30: number;
  days60: number;
  days90: number;
  overdue: number;
};

const app = express();
const port = Number(process.env.PORT ?? 4000);
const secret = process.env.JWT_SECRET ?? 'development-secret';
app.use(cors());
app.use('/api/transactions/read-boleto', express.json({ limit: '14mb' }));
app.use(express.json({ limit: '2mb' }));
const boletoFileUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BOLETO_FILE_SIZE_BYTES, files: 1, fields: 0 },
}).single('file');
const parseBoletoUpload: express.RequestHandler = (req, res, next) => {
  boletoFileUpload(req, res, (error) => {
    if (!error) {
      next();
      return;
    }
    if (error instanceof multer.MulterError) {
      const tooLarge = error.code === 'LIMIT_FILE_SIZE';
      res.status(tooLarge ? 413 : 400).json({
        message: tooLarge
          ? 'O arquivo deve ter no máximo 10 MB.'
          : 'Envie somente uma foto ou PDF do boleto.',
      });
      return;
    }
    next(error);
  });
};
const encryptionKey = crypto.createHash('sha256').update(secret).digest();
function isDuplicateKeyError(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 11000
  );
}

function encryptSecret(value: string) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey, iv);
  const encrypted = Buffer.concat([
    cipher.update(value, 'utf8'),
    cipher.final(),
  ]);
  return `${iv.toString('base64')}.${cipher.getAuthTag().toString('base64')}.${encrypted.toString('base64')}`;
}
function decryptSecret(value?: string) {
  if (!value) return '';
  try {
    const [iv, tag, encrypted] = value
      .split('.')
      .map((item) => Buffer.from(item, 'base64'));
    const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([
      decipher.update(encrypted),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return '';
  }
}
// Enriquece vendas com o selo derivado de quitação: saldo em aberto e
// recebido somados dos lançamentos gerados no faturamento. O status
// gravado da venda não muda (continua 'billed').
async function withSaleSettlement<T extends { status: string; transactionIds?: string[] }>(
  ownerId: string,
  sales: T[]
) {
  const transactionIds = sales.flatMap((sale) => sale.transactionIds ?? []);
  const transactions = transactionIds.length
    ? await Transaction.find({ ownerId, _id: { $in: transactionIds } })
        .select('amountCents status')
        .lean()
    : [];
  const byId = new Map(transactions.map((item) => [String(item._id), item]));
  return sales.map((sale) => ({
    ...sale,
    ...summarizeSaleSettlement(
      sale.status,
      (sale.transactionIds ?? [])
        .map((id) => byId.get(String(id)))
        .filter((item): item is NonNullable<typeof item> => Boolean(item))
    ),
  }));
}

app.get('/api/health', (_req, res) =>
  res.json({ status: 'ok', service: 'marcenaria-api' })
);

// TEMPORÁRIO (14/12/2026): verificação da padronização 50/50 sem expor
// a URI do Mongo. Retorna só contagens e somas, sem nomes nem ids.
// Protegido por token de uso único (só o hash fica no código).
// Remover após a conferência.
const VERIFY_STANDARDIZATION_TOKEN_HASH =
  '119f9efea8069080978a35169841e50a457137ded869f7f87492dcec7367eccd';
app.get('/api/verify-standardization-20261214', async (req, res) => {
  const provided = String(req.headers['x-verify-token'] ?? '');
  const providedHash = crypto
    .createHash('sha256')
    .update(provided)
    .digest('hex');
  const ok =
    providedHash.length === VERIFY_STANDARDIZATION_TOKEN_HASH.length &&
    crypto.timingSafeEqual(
      Buffer.from(providedHash),
      Buffer.from(VERIFY_STANDARDIZATION_TOKEN_HASH)
    );
  if (!ok) return res.status(401).json({ message: 'Token inválido.' });

  const sales = await Sale.find({}).lean();
  const billed = sales.filter((sale) => sale.status === 'billed');
  const ids = billed.flatMap((sale) => sale.transactionIds ?? []);
  const transactions = ids.length
    ? await Transaction.find({ _id: { $in: ids } })
        .select('description amountCents status')
        .lean()
    : [];
  const entries = transactions.filter((item) =>
    isSaleEntryTransaction(item.description)
  );
  const balances = transactions.filter(
    (item) => !isSaleEntryTransaction(item.description)
  );
  const summarize = (items: typeof transactions) => ({
    open: items.filter((item) => item.status === 'open').length,
    openCents: items
      .filter((item) => item.status === 'open')
      .reduce((sum, item) => sum + item.amountCents, 0),
    paid: items.filter((item) => item.status === 'paid').length,
    paidCents: items
      .filter((item) => item.status === 'paid')
      .reduce((sum, item) => sum + item.amountCents, 0),
    cancelled: items.filter((item) => item.status === 'cancelled').length,
  });
  const byId = new Map(transactions.map((item) => [String(item._id), item]));
  let settledSales = 0;
  let openBalanceSales = 0;
  for (const sale of billed) {
    const summary = summarizeSaleSettlement(
      sale.status,
      (sale.transactionIds ?? [])
        .map((id) => byId.get(String(id)))
        .filter((item): item is NonNullable<typeof item> => Boolean(item))
    );
    if (summary.settled) settledSales += 1;
    else if (summary.openBalanceCents > 0) openBalanceSales += 1;
  }
  const backupCount =
    (await mongoose.connection.db
      ?.collection('migration_backup_20261214_entrada')
      .countDocuments()) ?? 0;

  return res.json({
    sales: {
      total: sales.length,
      billed: billed.length,
      pendingBilling: sales.filter(
        (sale) => sale.status === 'pending_billing'
      ).length,
      settled: settledSales,
      openBalance: openBalanceSales,
    },
    entries: summarize(entries),
    balances: summarize(balances),
    backupCount,
  });
});
app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, email, password } = req.body as Record<string, string>;
    if (!name || !email || !password || password.length < 6)
      return res.status(400).json({
        message: 'Nome, e-mail e senha de 6 caracteres são obrigatórios.',
      });
    const normalized = email.toLowerCase().trim();
    if (await User.exists({ email: normalized }))
      return res
        .status(409)
        .json({ message: 'Este e-mail já está cadastrado.' });
    const user = await User.create({
      name: name.trim(),
      email: normalized,
      passwordHash: await bcrypt.hash(password, 12),
      role: 'admin',
    });
    return res.status(201).json({
      token: jwt.sign({ userId: user.id }, secret, { expiresIn: '7d' }),
    });
  } catch (error) {
    console.error(error);
    return res
      .status(500)
      .json({ message: 'Não foi possível criar o acesso.' });
  }
});
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body as Record<string, string>;
    const user = await User.findOne({ email: email?.toLowerCase().trim() });
    if (!user || !(await bcrypt.compare(password ?? '', user.passwordHash)))
      return res.status(401).json({ message: 'E-mail ou senha inválidos.' });
    return res.json({
      token: jwt.sign({ userId: user.id }, secret, { expiresIn: '7d' }),
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: 'Não foi possível entrar.' });
  }
});
app.get('/api/dashboard/summary', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const now = new Date();
  const defaultFrom = new Date(now.getFullYear(), now.getMonth(), 1);
  const defaultTo = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const fromInput = String(req.query.from ?? '');
  const toInput = String(req.query.to ?? '');
  const parsedFrom = fromInput
    ? new Date(`${fromInput}T00:00:00`)
    : defaultFrom;
  const parsedTo = toInput
    ? new Date(`${toInput}T23:59:59.999`)
    : new Date(defaultTo.getTime() - 1);
  const from = Number.isNaN(parsedFrom.getTime()) ? defaultFrom : parsedFrom;
  const to = Number.isNaN(parsedTo.getTime())
    ? new Date(defaultTo.getTime() - 1)
    : parsedTo;
  const startOfToday = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  );
  const monthStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
  );
  const monthEnd = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0, 23, 59, 59, 999)
  );
  const horizonEnd = (days: number) => {
    const end = new Date(startOfToday);
    end.setUTCDate(end.getUTCDate() + days - 1);
    end.setUTCHours(23, 59, 59, 999);
    return end;
  };
  const trailingStart = (days: number) => {
    const start = new Date(startOfToday);
    start.setUTCDate(start.getUTCDate() - (days - 1));
    return start;
  };
  const next30Days = horizonEnd(30);
  const end60Days = horizonEnd(60);
  const end90Days = horizonEnd(90);

  const [
    pendingQuotesCount,
    pendingTotals,
    billedTotals,
    transactionTotals,
    forecastRows,
    monthRealizedRows,
    monthForecastRows,
    realizedPeriodRows,
    projectionTransactionRows,
    projectionQuoteRows,
    projectionBilledRows,
  ] = await Promise.all([
    Quote.countDocuments({
      ownerId,
      status: 'pending',
      issueDate: { $gte: from, $lte: to },
    }),
    Quote.aggregate([
      {
        $match: {
          ownerId,
          status: 'pending',
          issueDate: { $gte: from, $lte: to },
        },
      },
      { $group: { _id: null, total: { $sum: '$finalCents' } } },
    ]),
    Sale.aggregate([
      {
        $match: {
          ownerId,
          status: 'billed',
          billedAt: { $gte: from, $lte: to },
        },
      },
      { $group: { _id: null, total: { $sum: '$totalCents' } } },
    ]),
    Transaction.aggregate([
      {
        $match: { ownerId, status: 'open', dueDate: { $gte: from, $lte: to } },
      },
      { $group: { _id: '$type', total: { $sum: '$amountCents' } } },
    ]),
    Transaction.aggregate<ForecastAggregateRow>([
      {
        $match: {
          ownerId,
          status: 'open',
          // Sem piso de data: vencidos entram na projeção (exigíveis hoje).
          dueDate: { $lte: next30Days },
        },
      },
      {
        $group: {
          _id: {
            date: {
              $dateToString: {
                format: '%Y-%m-%d',
                date: '$dueDate',
                timezone: 'UTC',
              },
            },
            type: '$type',
          },
          total: { $sum: '$amountCents' },
        },
      },
    ]),
    Transaction.aggregate<MonthlyCashFlowAggregateRow>([
      {
        $match: {
          ownerId,
          status: 'paid',
          paidAt: { $gte: monthStart, $lte: monthEnd },
        },
      },
      {
        $group: {
          _id: {
            date: {
              $dateToString: {
                format: '%Y-%m-%d',
                date: '$paidAt',
                timezone: 'UTC',
              },
            },
            type: '$type',
          },
          total: { $sum: '$amountCents' },
        },
      },
    ]),
    Transaction.aggregate<MonthlyCashFlowAggregateRow>([
      {
        $match: {
          ownerId,
          status: 'open',
          // Sem piso de data: vencidos entram no fluxo do mês (hoje).
          dueDate: { $lte: monthEnd },
        },
      },
      {
        $group: {
          _id: {
            date: {
              $dateToString: {
                format: '%Y-%m-%d',
                date: '$dueDate',
                timezone: 'UTC',
              },
            },
            type: '$type',
          },
          total: { $sum: '$amountCents' },
        },
      },
    ]),
    Transaction.aggregate<TransactionTotalsRow>([
      { $match: { ownerId, status: 'paid', paidAt: { $gte: from, $lte: to } } },
      { $group: { _id: '$type', total: { $sum: '$amountCents' } } },
    ]),
    // Projeções 30/60/90 dias dos cards. A receber/a pagar: contas abertas
    // com vencimento até o horizonte, incluindo as já vencidas (exigíveis).
    Transaction.aggregate<ProjectionTransactionRow>([
      {
        $match: { ownerId, status: 'open', dueDate: { $lte: end90Days } },
      },
      {
        $group: {
          _id: '$type',
          days30: {
            $sum: {
              $cond: [{ $lte: ['$dueDate', next30Days] }, '$amountCents', 0],
            },
          },
          days60: {
            $sum: {
              $cond: [{ $lte: ['$dueDate', end60Days] }, '$amountCents', 0],
            },
          },
          days90: { $sum: '$amountCents' },
          overdue: {
            $sum: {
              $cond: [{ $lt: ['$dueDate', startOfToday] }, '$amountCents', 0],
            },
          },
        },
      },
    ]),
    // Orçamentos pendentes pela data de validade (emissão + validade).
    Quote.aggregate<ProjectionTotalsRow>([
      { $match: { ownerId, status: 'pending' } },
      {
        $addFields: {
          expiresAt: {
            $add: [
              '$issueDate',
              { $multiply: [{ $ifNull: ['$validityDays', 10] }, 86400000] },
            ],
          },
        },
      },
      { $match: { expiresAt: { $lte: end90Days } } },
      {
        $group: {
          _id: null,
          days30: {
            $sum: {
              $cond: [{ $lte: ['$expiresAt', next30Days] }, '$finalCents', 0],
            },
          },
          days60: {
            $sum: {
              $cond: [{ $lte: ['$expiresAt', end60Days] }, '$finalCents', 0],
            },
          },
          days90: { $sum: '$finalCents' },
        },
      },
    ]),
    // Vendas faturadas: últimos 30/60/90 dias (realizado, não projeção).
    Sale.aggregate<ProjectionTotalsRow>([
      {
        $match: {
          ownerId,
          status: 'billed',
          billedAt: { $gte: trailingStart(90) },
        },
      },
      {
        $group: {
          _id: null,
          days30: {
            $sum: {
              $cond: [
                { $gte: ['$billedAt', trailingStart(30)] },
                '$totalCents',
                0,
              ],
            },
          },
          days60: {
            $sum: {
              $cond: [
                { $gte: ['$billedAt', trailingStart(60)] },
                '$totalCents',
                0,
              ],
            },
          },
          days90: { $sum: '$totalCents' },
        },
      },
    ]),
  ]);
  const forecastNext30Days = buildForecastSeries(startOfToday, forecastRows);
  const cashFlowMonth = buildMonthlyCashFlowSeries(
    now,
    monthRealizedRows,
    monthForecastRows
  );
  const forecastTotals = forecastNext30Days.reduce(
    (totals, day) => ({
      receivableCents: totals.receivableCents + day.receivableCents,
      payableCents: totals.payableCents + day.payableCents,
    }),
    { receivableCents: 0, payableCents: 0 }
  );
  const projectionFor = (type: 'receivable' | 'payable') => {
    const row = projectionTransactionRows.find((item) => item._id === type);
    return {
      days30: (row?.days30 ?? 0) / 100,
      days60: (row?.days60 ?? 0) / 100,
      days90: (row?.days90 ?? 0) / 100,
    };
  };
  const totalsProjection = (row?: ProjectionTotalsRow) => ({
    days30: (row?.days30 ?? 0) / 100,
    days60: (row?.days60 ?? 0) / 100,
    days90: (row?.days90 ?? 0) / 100,
  });
  const overdueCents = projectionTransactionRows.reduce(
    (sum, row) => sum + (row.overdue ?? 0),
    0
  );

  return res.json({
    pendingQuotes: (pendingTotals[0]?.total ?? 0) / 100,
    pendingQuotesCount,
    billedSales: (billedTotals[0]?.total ?? 0) / 100,
    receivable:
      (transactionTotals.find((item) => item._id === 'receivable')?.total ??
        0) / 100,
    payable:
      (transactionTotals.find((item) => item._id === 'payable')?.total ?? 0) /
      100,
    receivableNext30Days: forecastTotals.receivableCents / 100,
    payableNext30Days: forecastTotals.payableCents / 100,
    forecastNext30Days,
    cashFlowMonth,
    projections: {
      pendingQuotes: totalsProjection(projectionQuoteRows[0]),
      receivable: projectionFor('receivable'),
      billedSales: totalsProjection(projectionBilledRows[0]),
      payable: projectionFor('payable'),
    },
    overdue: overdueCents / 100,
    checks: 0,
    realizedBalance:
      ((realizedPeriodRows.find((item) => item._id === 'receivable')?.total ??
        0) -
        (realizedPeriodRows.find((item) => item._id === 'payable')?.total ??
          0)) /
      100,
  });
});
app.get('/api/account-plans', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  let plans = await AccountPlan.find({ ownerId, active: true })
    .sort({ code: 1 })
    .lean();
  if (!plans.length) {
    const settings = await CompanySettings.findOne({ ownerId })
      .select('accountPlansInitialized')
      .lean();
    const hasExistingPlans = await AccountPlan.exists({ ownerId });
    if (!settings?.accountPlansInitialized && !hasExistingPlans) {
      await AccountPlan.insertMany([
        {
          ownerId,
          name: 'Vendas de móveis planejados',
          code: '1.01',
          nature: 'income',
        },
        { ownerId, name: 'Outros serviços', code: '1.02', nature: 'income' },
        {
          ownerId,
          name: 'Materiais e insumos',
          code: '2.01',
          nature: 'expense',
        },
        { ownerId, name: 'Fretes e entregas', code: '2.02', nature: 'expense' },
        {
          ownerId,
          name: 'Despesas administrativas',
          code: '2.03',
          nature: 'expense',
        },
        { ownerId, name: 'Impostos e taxas', code: '2.04', nature: 'expense' },
      ]);
      plans = await AccountPlan.find({ ownerId, active: true })
        .sort({ code: 1 })
        .lean();
    }
    await CompanySettings.updateOne(
      { ownerId },
      { $set: { accountPlansInitialized: true } },
      { upsert: true }
    );
  }
  return res.json(plans);
});
app.post('/api/account-plans', requireAuth, async (req, res, next) => {
  try {
    const ownerId = await resolveOwnerId((req as any).userId as string);
    const { name, code, nature } = req.body as Record<string, unknown>;
    if (
      typeof name !== 'string' ||
      !name.trim() ||
      typeof code !== 'string' ||
      !code.trim() ||
      !['income', 'expense'].includes(String(nature))
    )
      return res
        .status(400)
        .json({ message: 'Nome, código e natureza são obrigatórios.' });
    const plan = await AccountPlan.create({
      ownerId,
      name: name.trim(),
      code: code.trim(),
      nature,
    });
    await CompanySettings.updateOne(
      { ownerId },
      { $set: { accountPlansInitialized: true } },
      { upsert: true }
    );
    return res.status(201).json(plan);
  } catch (error) {
    if (isDuplicateKeyError(error))
      return res
        .status(409)
        .json({ message: 'Já existe um plano de contas com esse código.' });
    return next(error);
  }
});
app.put('/api/account-plans/:id', requireAuth, async (req, res, next) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const { name, code, nature } = req.body as Record<string, unknown>;
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    typeof code !== 'string' ||
    !code.trim() ||
    !['income', 'expense'].includes(String(nature))
  )
    return res
      .status(400)
      .json({ message: 'Nome, código e natureza são obrigatórios.' });

  const current = await AccountPlan.findOne({
    _id: req.params.id,
    ownerId,
    active: true,
  }).lean();
  if (!current)
    return res.status(404).json({ message: 'Plano de contas não encontrado.' });
  const isReferenced = await Transaction.exists({
    ownerId,
    accountId: String(current._id),
  });
  if (
    isReferenced &&
    (current.code !== code.trim() || current.nature !== nature)
  )
    return res
      .status(409)
      .json({
        message:
          'Código e natureza não podem ser alterados enquanto o plano estiver vinculado a lançamentos.',
      });
  try {
    const plan = await AccountPlan.findOneAndUpdate(
      { _id: req.params.id, ownerId, active: true },
      { $set: { name: name.trim(), code: code.trim(), nature } },
      { new: true, runValidators: true }
    );
    return plan
      ? res.json(plan)
      : res.status(404).json({ message: 'Plano de contas não encontrado.' });
  } catch (error) {
    if (isDuplicateKeyError(error))
      return res
        .status(409)
        .json({ message: 'Já existe um plano de contas com esse código.' });
    return next(error);
  }
});
app.delete('/api/account-plans/:id', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const plan = await AccountPlan.findOne({
    _id: req.params.id,
    ownerId,
    active: true,
  })
    .select('_id')
    .lean();
  if (!plan)
    return res.status(404).json({ message: 'Plano de contas não encontrado.' });
  if (await Transaction.exists({ ownerId, accountId: String(plan._id) }))
    return res
      .status(409)
      .json({
        message:
          'Este plano está vinculado a lançamentos e não pode ser excluído.',
      });
  await AccountPlan.deleteOne({ _id: plan._id, ownerId });
  await CompanySettings.updateOne(
    { ownerId },
    { $set: { accountPlansInitialized: true } },
    { upsert: true }
  );
  return res.status(204).send();
});
app.get('/api/cost-centers', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  let centers = await CostCenter.find({ ownerId, active: true })
    .sort({ code: 1 })
    .lean();
  if (!centers.length) {
    const settings = await CompanySettings.findOne({ ownerId })
      .select('costCentersInitialized')
      .lean();
    const hasExistingCenters = await CostCenter.exists({ ownerId });
    if (!settings?.costCentersInitialized && !hasExistingCenters) {
      await CostCenter.insertMany([
        { ownerId, name: 'Produção', code: '100' },
        { ownerId, name: 'Instalação', code: '200' },
        { ownerId, name: 'Administrativo', code: '300' },
        { ownerId, name: 'Comercial', code: '400' },
      ]);
      centers = await CostCenter.find({ ownerId, active: true })
        .sort({ code: 1 })
        .lean();
    }
    await CompanySettings.updateOne(
      { ownerId },
      { $set: { costCentersInitialized: true } },
      { upsert: true }
    );
  }
  return res.json(centers);
});
app.post('/api/cost-centers', requireAuth, async (req, res, next) => {
  try {
    const ownerId = await resolveOwnerId((req as any).userId as string);
    const { name, code } = req.body as Record<string, unknown>;
    if (
      typeof name !== 'string' ||
      !name.trim() ||
      typeof code !== 'string' ||
      !code.trim()
    )
      return res
        .status(400)
        .json({ message: 'Nome e código são obrigatórios.' });
    const center = await CostCenter.create({
      ownerId,
      name: name.trim(),
      code: code.trim(),
    });
    await CompanySettings.updateOne(
      { ownerId },
      { $set: { costCentersInitialized: true } },
      { upsert: true }
    );
    return res.status(201).json(center);
  } catch (error) {
    if (isDuplicateKeyError(error))
      return res
        .status(409)
        .json({ message: 'Já existe um centro de custo com esse código.' });
    return next(error);
  }
});
app.put('/api/cost-centers/:id', requireAuth, async (req, res, next) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const { name, code } = req.body as Record<string, unknown>;
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    typeof code !== 'string' ||
    !code.trim()
  )
    return res.status(400).json({ message: 'Nome e código são obrigatórios.' });

  const current = await CostCenter.findOne({
    _id: req.params.id,
    ownerId,
    active: true,
  }).lean();
  if (!current)
    return res.status(404).json({ message: 'Centro de custo não encontrado.' });
  if (
    (await Transaction.exists({
      ownerId,
      costCenterId: String(current._id),
    })) &&
    current.code !== code.trim()
  )
    return res
      .status(409)
      .json({
        message:
          'O código não pode ser alterado enquanto o centro estiver vinculado a lançamentos.',
      });
  try {
    const center = await CostCenter.findOneAndUpdate(
      { _id: req.params.id, ownerId, active: true },
      { $set: { name: name.trim(), code: code.trim() } },
      { new: true, runValidators: true }
    );
    return center
      ? res.json(center)
      : res.status(404).json({ message: 'Centro de custo não encontrado.' });
  } catch (error) {
    if (isDuplicateKeyError(error))
      return res
        .status(409)
        .json({ message: 'Já existe um centro de custo com esse código.' });
    return next(error);
  }
});
app.delete('/api/cost-centers/:id', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const center = await CostCenter.findOne({
    _id: req.params.id,
    ownerId,
    active: true,
  })
    .select('_id')
    .lean();
  if (!center)
    return res.status(404).json({ message: 'Centro de custo não encontrado.' });
  if (await Transaction.exists({ ownerId, costCenterId: String(center._id) }))
    return res
      .status(409)
      .json({
        message:
          'Este centro de custo está vinculado a lançamentos e não pode ser excluído.',
      });
  await CostCenter.deleteOne({ _id: center._id, ownerId });
  await CompanySettings.updateOne(
    { ownerId },
    { $set: { costCentersInitialized: true } },
    { upsert: true }
  );
  return res.status(204).send();
});
app.get('/api/transactions', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const filter: Record<string, unknown> = { ownerId };
  if (['receivable', 'payable'].includes(String(req.query.type)))
    filter.type = req.query.type;
  if (['open', 'paid', 'cancelled'].includes(String(req.query.status)))
    filter.status = req.query.status;
  const dateRange = parseDateRange(req.query.from, req.query.to);
  if (!dateRange)
    return res
      .status(400)
      .json({ message: 'Informe um período de datas válido.' });
  if (dateRange.from || dateRange.to)
    filter.dueDate = {
      ...(dateRange.from ? { $gte: dateRange.from } : {}),
      ...(dateRange.to ? { $lte: dateRange.to } : {}),
    };
  return res.json(
    await Transaction.find(filter).sort({ dueDate: 1, createdAt: -1 }).lean()
  );
});
app.put('/api/transactions/:id', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const input = parseTransactionUpdateInput(req.body);
  if (!input)
    return res
      .status(400)
      .json({
        message: 'Informe tipo, descrição, valor e vencimento válidos.',
      });

  const current = await Transaction.findOne({ _id: req.params.id, ownerId })
    .select('_id status')
    .lean();
  if (!current)
    return res.status(404).json({ message: 'Lançamento não encontrado.' });
  if (current.status !== 'open')
    return res
      .status(409)
      .json({ message: 'Somente lançamentos em aberto podem ser editados.' });
  if (await Sale.exists({ ownerId, transactionIds: String(current._id) }))
    return res
      .status(409)
      .json({
        message:
          'Este lançamento foi gerado por uma venda e deve ser alterado pelo faturamento.',
      });

  if (input.accountId) {
    const account = await AccountPlan.findOne({
      _id: input.accountId,
      ownerId,
      active: true,
      nature: input.type === 'receivable' ? 'income' : 'expense',
    })
      .select('_id')
      .lean();
    if (!account)
      return res
        .status(400)
        .json({
          message:
            'Selecione um plano de contas ativo compatível com o tipo do lançamento.',
        });
  }
  if (
    input.costCenterId &&
    !(await CostCenter.exists({
      _id: input.costCenterId,
      ownerId,
      active: true,
    }))
  )
    return res
      .status(400)
      .json({ message: 'O centro de custo selecionado não está disponível.' });
  if (
    input.customerId &&
    !(await Customer.exists({ _id: input.customerId, ownerId }))
  )
    return res
      .status(400)
      .json({ message: 'O cliente selecionado não foi encontrado.' });

  const update = {
    ...input,
    ...(input.paymentMethod ? { paymentMethod: input.paymentMethod } : {}),
  };
  const transaction = await Transaction.findOneAndUpdate(
    { _id: req.params.id, ownerId, status: 'open' },
    { $set: update },
    { new: true, runValidators: true }
  );
  return transaction
    ? res.json(transaction)
    : res
        .status(409)
        .json({
          message: 'O lançamento não está mais disponível para edição.',
        });
});
app.delete('/api/transactions/:id', requireAuth, async (req, res) => {
  const ownerId = (req as any).userId as string;
  const transaction = await Transaction.findOne({ _id: req.params.id, ownerId })
    .select('_id status')
    .lean();
  if (!transaction)
    return res.status(404).json({ message: 'Lançamento não encontrado.' });
  if (transaction.status !== 'open')
    return res
      .status(409)
      .json({ message: 'Somente lançamentos em aberto podem ser excluídos.' });
  if (await Sale.exists({ ownerId, transactionIds: String(transaction._id) }))
    return res
      .status(409)
      .json({
        message:
          'Este lançamento foi gerado por uma venda e não pode ser excluído.',
      });

  const isRecurring = transaction.recurrence !== 'none';
  if (!isRecurring) {
    await Transaction.deleteOne({
      _id: transaction._id,
      ownerId,
      status: 'open',
    });
    return res.status(204).send();
  }

  const confirmAll = confirm(
    `Este lançamento faz parte de um plano recorrente (${transaction.recurrenceCount} parcelas).\n\nExcluir apenas este lançamento (índice ${transaction.recurrenceIndex}) ou todas as ${transaction.recurrenceCount} parcelas?`
  );
  if (confirmAll) {
    await Transaction.deleteMany({
      ownerId,
      type: transaction.type,
      description: new RegExp(
        `^${String(transaction.description)
          .replace(/\(\d+\/\d+\)$/, '')
          .trim()}`
      ),
      amountCents: transaction.amountCents,
      dueDate: transaction.dueDate,
      recurrence: transaction.recurrence,
      recurrenceIndex: { $ne: transaction.recurrenceIndex },
      status: 'open',
    }).exec();
    await Transaction.deleteOne({
      _id: transaction._id,
      ownerId,
      status: 'open',
    });
  } else {
    await Transaction.deleteOne({
      _id: transaction._id,
      ownerId,
      status: 'open',
    });
  }
  return res.status(204).send();
});
app.post('/api/transactions', requireAuth, async (req, res) => {
  try {
    const ownerId = await resolveOwnerId((req as any).userId as string);
    const {
      type,
      description,
      amountCents,
      dueDate,
      notes,
      accountId,
      costCenterId,
      contactName,
      customerId,
      paymentMethod,
      recurrence,
      recurrenceCount,
    } = req.body as Record<string, unknown>;
    if (
      !['receivable', 'payable'].includes(String(type)) ||
      !String(description ?? '').trim() ||
      Number(amountCents) <= 0 ||
      !dueDate
    )
      return res.status(400).json({
        message: 'Tipo, descrição, valor e vencimento são obrigatórios.',
      });

    const existingTransaction = await Transaction.findOne({
      ownerId,
      type,
      description: String(description).trim(),
      amountCents: Number(amountCents),
      dueDate: new Date(String(dueDate)),
    }).lean();
    if (existingTransaction) {
      return res
        .status(409)
        .json({
          message:
            'Já existe um lançamento com esta descrição, valor e data de vencimento.',
        });
    }

    const normalizedRecurrence =
      recurrence === 'monthly' || recurrence === 'yearly' ? recurrence : 'none';
    if (normalizedRecurrence === 'none') {
      return res.status(201).json(
        await Transaction.create({
          ownerId,
          type,
          description: String(description).trim(),
          amountCents: Number(amountCents),
          dueDate: new Date(String(dueDate)),
          notes,
          accountId,
          costCenterId,
          contactName,
          customerId,
          paymentMethod,
          recurrence: normalizedRecurrence,
        })
      );
    }

    const count = Math.max(1, Math.min(120, Number(recurrenceCount) || 1));
    const recurring = createRecurringInstallments(
      Number(amountCents),
      count,
      new Date(String(dueDate)),
      normalizedRecurrence
    );
    const transactions = await Transaction.insertMany(
      recurring.map((item, index) => ({
        ownerId,
        type,
        description:
          count > 1
            ? `${String(description).trim()} (${index + 1}/${count})`
            : String(description).trim(),
        amountCents: item.amountCents,
        dueDate: item.dueDate,
        notes,
        accountId,
        costCenterId,
        contactName,
        customerId,
        paymentMethod,
        recurrence: normalizedRecurrence,
        recurrenceCount: count,
        recurrenceIndex: index + 1,
      }))
    );
    return res.status(201).json(transactions);
  } catch (error) {
    if (error instanceof RangeError)
      return res.status(400).json({ message: error.message });
    return res
      .status(400)
      .json({ message: 'Não foi possível cadastrar o lançamento.' });
  }
});
app.post('/api/transactions/:id/pay', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const paymentMethod = String(req.body?.paymentMethod ?? 'other');
  const transaction = await Transaction.findOneAndUpdate(
    { _id: req.params.id, ownerId, status: 'open' },
    { $set: { status: 'paid', paidAt: new Date(), paymentMethod } },
    { new: true }
  );
  return transaction
    ? res.json(transaction)
    : res
        .status(404)
        .json({ message: 'Lançamento não encontrado ou já baixado.' });
});
// Leitura de boleto por IA: usa o provedor/chave configurados em
// Configurações > Integração com IA (ou as variáveis de ambiente).
// Sem chave configurada, devolve o diagnóstico para preenchimento manual.
async function readBoletoWithAi(
  ownerId: string,
  boletoDataUrl: string
): Promise<{ boleto: ParsedBoleto; provider: 'openai' | 'gemini' } | null> {
  const settings = await CompanySettings.findOne({ ownerId })
    .select('openAiApiKeyEncrypted geminiApiKeyEncrypted aiProvider')
    .lean();
  const keys = {
    openai: decryptSecret(settings?.openAiApiKeyEncrypted) || process.env.OPENAI_API_KEY?.trim() || '',
    gemini: decryptSecret(settings?.geminiApiKeyEncrypted) || process.env.GEMINI_API_KEY?.trim() || '',
  };
  const preferred = settings?.aiProvider === 'gemini' ? 'gemini' : 'openai';
  const provider = keys[preferred] ? preferred : preferred === 'gemini' ? 'openai' : 'gemini';
  const apiKey = keys[provider];
  if (!apiKey) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45000);
  try {
    const response =
      provider === 'gemini'
        ? await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash'}:generateContent`,
            {
              method: 'POST',
              signal: controller.signal,
              headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
              body: JSON.stringify(createGeminiBoletoRequest(boletoDataUrl)),
            }
          )
        : await fetch('https://api.openai.com/v1/responses', {
            method: 'POST',
            signal: controller.signal,
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
              model: process.env.OPENAI_VISION_MODEL?.trim() || 'gpt-4o-mini',
              input: [
                {
                  role: 'user',
                  content: [
                    { type: 'input_text', text: BOLETO_PROMPT },
                    createBoletoInputContent(boletoDataUrl),
                  ],
                },
              ],
            }),
          });
    if (!response.ok) {
      throw new Error(
        `O provedor de IA (${provider}) recusou a leitura (HTTP ${response.status}). Confira a chave em Configurações.`
      );
    }
    const payload = await response.json();
    const boleto =
      provider === 'gemini'
        ? parseGeminiBoletoResponse(payload)
        : parseOpenAiBoletoResponse(payload);
    return { boleto, provider };
  } finally {
    clearTimeout(timeout);
  }
}

app.post(
  '/api/transactions/read-boleto',
  requireAuth,
  parseBoletoUpload,
  async (req, res) => {
    try {
      const file = req.file;
      if (!file) {
        return res.status(400).json({ message: 'Nenhum arquivo enviado.' });
      }
      const boletoDataUrl = createBoletoFileDataUrl({
        mimeType: file.mimetype,
        name: file.originalname,
        buffer: file.buffer,
      });
      const ownerId = await resolveOwnerId((req as any).userId as string);
      const result = await readBoletoWithAi(ownerId, boletoDataUrl);
      if (!result) {
        return res.json({
          description: '',
          amount: null,
          dueDate: null,
          diagnostic: `Arquivo processado com sucesso: ${file.originalname} (${file.mimetype}), tamanho: ${Math.round(file.size / 1024)}KB. Nenhuma chave de IA configurada — preencha os dados manualmente ou configure em Configurações > Integração com IA.`,
        });
      }
      return res.json({
        ...result.boleto,
        diagnostic: `Boleto lido com IA (${result.provider}). Confira os dados antes de salvar.`,
      });
    } catch (error) {
      const err =
        error instanceof Error ? error : new Error('Erro desconhecido');
      return res
        .status(400)
        .json({ message: err.message || 'Erro ao processar boleto.' });
    }
  }
);
function isValidMimoApiKey(provided: unknown): boolean {
  const expected = process.env.MIMO_API_KEY?.trim();
  if (!expected || typeof provided !== 'string' || !provided) return false;
  const providedBuffer = Buffer.from(provided);
  const expectedBuffer = Buffer.from(expected);
  if (providedBuffer.length !== expectedBuffer.length) return false;
  return crypto.timingSafeEqual(providedBuffer, expectedBuffer);
}

// Endpoint da integração com a Mimo: o cliente fotografa o boleto, a Mimo
// lê os dados da foto e envia aqui para criar o lançamento (a pagar por
// padrão; "type": "receivable" para boleto a receber). Reenviar o mesmo
// boleto devolve 409 sem duplicar.
// Autenticação por chave de integração (X-Api-Key), não por JWT de usuário.
app.post('/api/integrations/mimo/boleto', async (req, res) => {
  if (!process.env.MIMO_API_KEY?.trim())
    return res
      .status(503)
      .json({ message: 'Integração com a Mimo não configurada.' });
  if (!isValidMimoApiKey(req.headers['x-api-key']))
    return res.status(401).json({ message: 'Chave de integração inválida.' });
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const ownerEmail = String(
      body.ownerEmail ?? process.env.MIMO_OWNER_EMAIL ?? ''
    )
      .toLowerCase()
      .trim();
    if (!ownerEmail)
      return res
        .status(400)
        .json({ message: 'Informe o e-mail da conta (ownerEmail).' });
    const owner = await User.findOne({ email: ownerEmail })
      .select('_id')
      .lean();
    if (!owner)
      return res
        .status(404)
        .json({ message: 'Conta não encontrada para o e-mail informado.' });

    let input;
    try {
      input = parseMimoBoletoInput(body);
    } catch (error) {
      return res.status(400).json({
        message:
          error instanceof RangeError
            ? error.message
            : 'Informe descrição, valor e vencimento (AAAA-MM-DD) válidos.',
      });
    }

    const ownerId = await resolveOwnerId(String(owner._id));
    const existing = await Transaction.findOne(
      mimoBoletoDuplicateFilter(ownerId, input)
    ).lean();
    if (existing) {
      return res.status(409).json({
        message:
          'Já existe um lançamento com esta descrição, valor e data de vencimento. O boleto não foi duplicado.',
        transaction: existing,
      });
    }

    const transaction = await Transaction.create({
      ownerId,
      type: input.type,
      description: input.description,
      amountCents: input.amountCents,
      dueDate: input.dueDate,
      notes: input.notes,
      accountId: input.accountId,
      costCenterId: input.costCenterId,
      contactName: input.contactName,
      customerId: '',
      paymentMethod: input.paymentMethod,
      recurrence: 'none',
    });
    return res.status(201).json(transaction);
  } catch {
    return res
      .status(400)
      .json({ message: 'Não foi possível cadastrar o lançamento.' });
  }
});
app.get('/api/companies/cnpj/:cnpj', requireAuth, async (req, res) => {
  const cnpj = String(req.params.cnpj).replace(/\D/g, '');
  if (cnpj.length !== 14 || /^([0-9])\1+$/.test(cnpj))
    return res
      .status(400)
      .json({ message: 'Informe um CNPJ válido com 14 dígitos.' });
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    const response = await fetch(
      `https://brasilapi.com.br/api/cnpj/v1/${cnpj}`,
      {
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'ColiMarcenaria/0.1',
        },
      }
    );
    clearTimeout(timeout);
    if (!response.ok)
      return res.status(response.status === 404 ? 404 : 502).json({
        message:
          response.status === 404
            ? 'CNPJ não encontrado.'
            : 'O serviço de consulta CNPJ está indisponível.',
      });
    const data = (await response.json()) as Record<string, unknown>;
    return res.json({
      document: cnpj,
      name: data.razao_social ?? '',
      tradeName: data.nome_fantasia ?? '',
      phone: data.ddd_telefone_1 ?? '',
      email: data.email ?? '',
      zipCode: data.cep ?? '',
      address: data.logradouro ?? '',
      number: data.numero ?? '',
      complement: data.complemento ?? '',
      neighborhood: data.bairro ?? '',
      city: data.municipio ?? '',
      state: data.uf ?? '',
    });
  } catch (error) {
    console.error('CNPJ lookup failed:', error);
    return res
      .status(502)
      .json({ message: 'Não foi possível consultar o CNPJ agora.' });
  }
});
app.get('/api/customers', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const search = String(req.query.search ?? '').trim();
  const filter = search
    ? {
        ownerId,
        $or: [
          { name: new RegExp(search, 'i') },
          { email: new RegExp(search, 'i') },
          { document: new RegExp(search, 'i') },
        ],
      }
    : { ownerId };
  return res.json(await Customer.find(filter).sort({ createdAt: -1 }).lean());
});
app.get('/api/customers/:id/history', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const customerId = req.params.id;
  const customer = await Customer.findOne({ _id: customerId, ownerId })
    .select('_id name')
    .lean();
  if (!customer)
    return res.status(404).json({ message: 'Cliente não encontrado.' });
  const [quotes, sales, transactions] = await Promise.all([
    Quote.find({ ownerId, customerId }).sort({ createdAt: -1 }).lean(),
    Sale.find({ ownerId, customerId }).sort({ createdAt: -1 }).lean(),
    Transaction.find({
      ownerId,
      $or: [{ customerId }, { contactName: customer.name }],
    })
      .sort({ dueDate: -1, createdAt: -1 })
      .lean(),
  ]);
  return res.json({ quotes, sales: await withSaleSettlement(ownerId, sales), transactions });
});
app.post('/api/customers', requireAuth, async (req, res) => {
  try {
    const ownerId = await resolveOwnerId((req as any).userId as string);
    const { name } = req.body as { name?: string };
    if (!name?.trim())
      return res.status(400).json({ message: 'Informe o nome do cliente.' });
    return res
      .status(201)
      .json(await Customer.create({ ...req.body, ownerId, name: name.trim() }));
  } catch {
    return res
      .status(400)
      .json({ message: 'Não foi possível cadastrar o cliente.' });
  }
});
app.put('/api/customers/:id', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const customer = await Customer.findOneAndUpdate(
    { _id: req.params.id, ownerId },
    { $set: req.body },
    { new: true, runValidators: true }
  );
  return customer
    ? res.json(customer)
    : res.status(404).json({ message: 'Cliente não encontrado.' });
});
app.delete('/api/customers/:id', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const customer = await Customer.findOne({ _id: req.params.id, ownerId })
    .select('_id name')
    .lean();
  if (!customer)
    return res.status(404).json({ message: 'Cliente não encontrado.' });
  const customerId = String(customer._id);
  const [quote, sale, transaction, appointment] = await Promise.all([
    Quote.exists({ ownerId, customerId }),
    Sale.exists({ ownerId, customerId }),
    Transaction.exists({
      ownerId,
      $or: [{ customerId }, { contactName: customer.name }],
    }),
    Appointment.exists({ ownerId, customerId }),
  ]);
  if (quote || sale || transaction || appointment)
    return res
      .status(409)
      .json({
        message:
          'Este cliente tem histórico vinculado. Remova os registros relacionados antes de excluí-lo.',
      });
  const result = await Customer.deleteOne({ _id: req.params.id, ownerId });
  return result.deletedCount
    ? res.status(204).send()
    : res.status(404).json({ message: 'Cliente não encontrado.' });
});
app.get('/api/settings/company', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const settings = await CompanySettings.findOneAndUpdate(
    { ownerId },
    {
      $setOnInsert: {
        ownerId,
        tradeName: 'Coli Marcenaria',
        defaultQuoteValidityDays: 10,
      },
    },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );
  if (settings.tradeName === 'Lucas Marcenaria') {
    settings.tradeName = 'Coli Marcenaria';
    await settings.save();
  }
  return res.json(settings.toObject());
});
app.put('/api/settings/company', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  return res.json(
    await CompanySettings.findOneAndUpdate(
      { ownerId },
      { $set: { ...req.body, ownerId } },
      { new: true, upsert: true, runValidators: true }
    ).lean()
  );
});
app.get('/api/settings/ai', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const settings = await CompanySettings.findOne({ ownerId })
    .select('openAiApiKeyEncrypted geminiApiKeyEncrypted aiProvider')
    .lean();
  const openAiKey = decryptSecret(settings?.openAiApiKeyEncrypted);
  const geminiKey = decryptSecret(settings?.geminiApiKeyEncrypted);
  const maskKey = (key: string) =>
    key ? `${key.slice(0, 7)}...${key.slice(-4)}` : '';
  return res.json({
    provider: settings?.aiProvider ?? 'openai',
    providers: {
      openai: {
        configured: Boolean(openAiKey || process.env.OPENAI_API_KEY),
        masked: maskKey(openAiKey),
      },
      gemini: {
        configured: Boolean(geminiKey || process.env.GEMINI_API_KEY),
        masked: maskKey(geminiKey),
      },
    },
  });
});
app.put('/api/settings/ai', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const legacyRequest = req.body?.provider === undefined;
  const apiKey = String(req.body?.apiKey ?? '').trim();
  const provider = req.body?.provider ?? 'openai';
  if (provider !== 'openai' && provider !== 'gemini')
    return res
      .status(400)
      .json({ message: 'Selecione um provedor de IA válido.' });
  if (apiKey && provider === 'openai' && !apiKey.startsWith('sk-'))
    return res
      .status(400)
      .json({ message: 'A chave da OpenAI parece inválida.' });
  if (apiKey.length > 512)
    return res
      .status(400)
      .json({ message: 'A chave da IA excede o tamanho permitido.' });
  const keyField =
    provider === 'gemini' ? 'geminiApiKeyEncrypted' : 'openAiApiKeyEncrypted';
  const settings = await CompanySettings.findOneAndUpdate(
    { ownerId },
    {
      $set: {
        aiProvider: provider,
        ...(apiKey ? { [keyField]: encryptSecret(apiKey) } : {}),
      },
      ...(legacyRequest && !apiKey
        ? { $unset: { openAiApiKeyEncrypted: 1 } }
        : {}),
      $setOnInsert: {
        ownerId,
        tradeName: 'Coli Marcenaria',
        defaultQuoteValidityDays: 10,
      },
    },
    { new: true, upsert: true }
  ).lean();
  const storedOpenAiKey = decryptSecret(settings?.openAiApiKeyEncrypted);
  const storedGeminiKey = decryptSecret(settings?.geminiApiKeyEncrypted);
  const maskKey = (key: string) =>
    key ? `${key.slice(0, 7)}...${key.slice(-4)}` : '';
  return res.json({
    provider,
    providers: {
      openai: {
        configured: Boolean(storedOpenAiKey || process.env.OPENAI_API_KEY),
        masked: maskKey(storedOpenAiKey),
      },
      gemini: {
        configured: Boolean(storedGeminiKey || process.env.GEMINI_API_KEY),
        masked: maskKey(storedGeminiKey),
      },
    },
  });
});
app.get('/api/appointments', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const filter: Record<string, unknown> = { ownerId };
  const dateRange = parseDateRange(req.query.from, req.query.to);
  if (!dateRange)
    return res
      .status(400)
      .json({ message: 'Informe um período de datas válido.' });
  if (dateRange.from || dateRange.to)
    filter.scheduledAt = {
      ...(dateRange.from ? { $gte: dateRange.from } : {}),
      ...(dateRange.to ? { $lte: dateRange.to } : {}),
    };
  return res.json(
    await Appointment.find(filter).sort({ scheduledAt: 1 }).lean()
  );
});
app.post('/api/appointments', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const input = parseAppointmentInput(req.body);
  if (!input)
    return res.status(400).json({
      message:
        'Informe cliente, título e data e hora válidos para o agendamento.',
    });
  const customer = await Customer.findOne({ _id: input.customerId, ownerId })
    .select('_id name')
    .lean();
  if (!customer)
    return res.status(404).json({ message: 'Cliente não encontrado.' });
  return res.status(201).json(
    await Appointment.create({
      ...input,
      ownerId,
      customerName: customer.name,
    })
  );
});
app.put('/api/appointments/:id', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const input = parseAppointmentInput(req.body);
  if (!input)
    return res.status(400).json({
      message:
        'Informe cliente, título e data e hora válidos para o agendamento.',
    });
  const customer = await Customer.findOne({ _id: input.customerId, ownerId })
    .select('_id name')
    .lean();
  if (!customer)
    return res.status(404).json({ message: 'Cliente não encontrado.' });
  const appointment = await Appointment.findOneAndUpdate(
    { _id: req.params.id, ownerId },
    { $set: { ...input, customerName: customer.name } },
    { new: true, runValidators: true }
  ).lean();
  return appointment
    ? res.json(appointment)
    : res.status(404).json({ message: 'Agendamento não encontrado.' });
});
app.delete('/api/appointments/:id', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const result = await Appointment.deleteOne({ _id: req.params.id, ownerId });
  return result.deletedCount
    ? res.status(204).send()
    : res.status(404).json({ message: 'Agendamento não encontrado.' });
});
app.get('/api/quotes', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  return res.json(await Quote.find({ ownerId }).sort({ number: -1 }).lean());
});
app.post('/api/quotes', requireAuth, async (req, res) => {
  try {
    const ownerId = await resolveOwnerId((req as any).userId as string);
    const last = await Quote.findOne({ ownerId })
      .sort({ number: -1 })
      .select('number')
      .lean();
    const body = req.body as Partial<QuoteDocument>;
    if (!body.customerId || !body.customerName || !body.items?.length)
      return res
        .status(400)
        .json({ message: 'Cliente e pelo menos um item são obrigatórios.' });
    return res.status(201).json(
      await Quote.create({
        ...body,
        ownerId,
        number: (last?.number ?? 0) + 1,
      })
    );
  } catch {
    return res
      .status(400)
      .json({ message: 'Não foi possível salvar o orçamento.' });
  }
});
app.put('/api/quotes/:id', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const quote = await Quote.findOneAndUpdate(
    { _id: req.params.id, ownerId, status: { $in: ['draft', 'pending'] } },
    { $set: req.body },
    { new: true, runValidators: true }
  );
  return quote
    ? res.json(quote)
    : res.status(404).json({
        message: 'Orçamento não encontrado ou não pode mais ser editado.',
      });
});
app.delete('/api/quotes/:id', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const quote = await Quote.findOne({ _id: req.params.id, ownerId })
    .select('_id status')
    .lean();
  if (!quote)
    return res.status(404).json({ message: 'Orçamento não encontrado.' });
  if (
    quote.status === 'approved' ||
    (await Sale.exists({ ownerId, quoteId: String(quote._id) }))
  )
    return res
      .status(409)
      .json({
        message:
          'Orçamentos aprovados ou vinculados a uma venda não podem ser excluídos.',
      });
  const result = await Quote.deleteOne({ _id: quote._id, ownerId });
  return result.deletedCount
    ? res.status(204).send()
    : res.status(404).json({ message: 'Orçamento não encontrado.' });
});
app.get('/api/quotes/follow-ups', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const quotes = await Quote.find({
    ownerId,
    status: 'pending',
    sentAt: { $exists: true, $ne: null },
  })
    .select('_id number customerId customerName finalCents sentAt')
    .sort({ sentAt: 1 })
    .lean();
  const customers = await Customer.find({
    ownerId,
    _id: { $in: quotes.map((quote) => quote.customerId) },
  })
    .select('_id phone whatsapp')
    .lean();
  const contacts = new Map(
    customers.map((customer) => [String(customer._id), customer])
  );
  return res.json(
    quotes.map((quote) => {
      const customer = contacts.get(quote.customerId);
      return { ...quote, phone: customer?.phone, whatsapp: customer?.whatsapp };
    })
  );
});
app.post('/api/quotes/:id/sent', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const quote = await Quote.findOneAndUpdate(
    { _id: req.params.id, ownerId, status: { $in: ['draft', 'pending'] } },
    { $set: { sentAt: new Date(), status: 'pending' } },
    { new: true, runValidators: true }
  );
  return quote
    ? res.json(quote)
    : res.status(404).json({
        message: 'Orçamento não encontrado ou não pode mais ser enviado.',
      });
});
app.post('/api/quotes/:id/approve', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const quote = await Quote.findOne({ _id: req.params.id, ownerId });
  if (!quote)
    return res.status(404).json({ message: 'Orçamento não encontrado.' });
  if (quote.status === 'approved')
    return res.json(await Sale.findOne({ quoteId: quote.id }).lean());
  if (!['draft', 'pending'].includes(quote.status))
    return res
      .status(409)
      .json({ message: 'Este orçamento não pode ser aprovado.' });
  const existingSale = await Sale.findOne({ quoteId: quote.id });
  if (existingSale) {
    await Quote.updateOne({ _id: quote.id }, { $set: { status: 'approved' } });
    return res.json(existingSale.toObject());
  }
  const sale = await Sale.create({
    ownerId,
    quoteId: quote.id,
    quoteNumber: quote.number,
    customerId: quote.customerId,
    customerName: quote.customerName,
    items: quote.items,
    totalCents: quote.finalCents,
    paymentTerms: quote.paymentTerms,
    status: 'pending_billing',
  });
  await Quote.updateOne({ _id: quote.id }, { $set: { status: 'approved' } });
  return res.status(201).json(sale);
});
app.get('/api/sales', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const sales = await Sale.find({ ownerId }).sort({ createdAt: -1 }).lean();
  return res.json(await withSaleSettlement(ownerId, sales));
});
app.post('/api/sales/:id/bill', requireAuth, async (req, res) => {
  try {
    const ownerId = await resolveOwnerId((req as any).userId as string);
    const {
      paymentMethod,
      downPaymentCents,
      dueDate,
      installmentCount = 1,
    } = req.body as {
      paymentMethod?: string;
      downPaymentCents?: number;
      dueDate?: string;
      installmentCount?: number;
    };
    const sale = await Sale.findOne({
      _id: req.params.id,
      ownerId,
      status: 'pending_billing',
    });
    if (!sale)
      return res
        .status(409)
        .json({ message: 'Venda não encontrada ou já faturada.' });

    let paymentSplit: ReturnType<typeof splitSalePayment>;
    try {
      paymentSplit = splitSalePayment(sale.totalCents);
    } catch (error) {
      if (error instanceof RangeError)
        return res.status(400).json({ message: error.message });
      throw error;
    }
    if (
      downPaymentCents !== undefined &&
      Number(downPaymentCents) !== paymentSplit.downPaymentCents
    ) {
      return res.status(400).json({
        message: 'A entrada deve corresponder a 50% do total da venda.',
      });
    }
    const parsedInstallmentCount = Number(installmentCount);
    if (
      !Number.isInteger(parsedInstallmentCount) ||
      parsedInstallmentCount < 1 ||
      parsedInstallmentCount > 120
    ) {
      return res.status(400).json({
        message: 'A quantidade de parcelas deve estar entre 1 e 120.',
      });
    }

    const firstDueDate =
      typeof dueDate === 'string'
        ? new Date(`${dueDate}T00:00:00.000Z`)
        : new Date(Number.NaN);
    if (
      typeof dueDate !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(dueDate) ||
      Number.isNaN(firstDueDate.getTime()) ||
      firstDueDate.toISOString().slice(0, 10) !== dueDate
    ) {
      return res.status(400).json({
        message: 'Informe uma data válida para o pagamento do saldo.',
      });
    }
    let installments: ReturnType<typeof createInstallments> = [];
    try {
      installments = createInstallments(
        paymentSplit.balanceDueCents,
        parsedInstallmentCount,
        firstDueDate
      );
    } catch (error) {
      if (error instanceof RangeError)
        return res.status(400).json({ message: error.message });
      throw error;
    }

    const incomeAccount = await AccountPlan.findOne({
      ownerId,
      active: true,
      nature: 'income',
    })
      .sort({ code: 1 })
      .lean();
    const transactionIds: string[] = [];
    // Regra da marcenaria: 50% à vista na aprovação do pedido e o
    // restante na entrega/instalação. A entrada já nasce recebida
    // (paid, com paidAt do faturamento); só o saldo fica a receber.
    const entryDate = new Date();
    const entryTransaction = await Transaction.create({
      ownerId,
      type: 'receivable',
      description: `Entrada 50% venda #${sale.quoteNumber} - ${sale.customerName}`,
      amountCents: paymentSplit.downPaymentCents,
      dueDate: entryDate,
      status: 'paid',
      paidAt: entryDate,
      accountId: incomeAccount?._id.toString(),
      customerId: sale.customerId,
      contactName: sale.customerName,
      paymentMethod,
      notes:
        'Entrada de 50% recebida à vista no faturamento da venda; o restante vence na entrega/instalação.',
    });
    transactionIds.push(entryTransaction.id);
    if (installments.length) {
      const pendingTransactions = await Transaction.insertMany(
        installments.map((installment, index) => ({
          ownerId,
          type: 'receivable' as const,
          description: `Parcela ${index + 1}/${installments.length} venda #${sale.quoteNumber} - ${sale.customerName}`,
          amountCents: installment.amountCents,
          dueDate: installment.dueDate,
          status: 'open' as const,
          accountId: incomeAccount?._id.toString(),
          customerId: sale.customerId,
          contactName: sale.customerName,
          paymentMethod,
          notes: `Restante da venda #${sale.quoteNumber}, a receber na entrega/instalação do serviço.`,
        }))
      );
      transactionIds.push(
        ...pendingTransactions.map((transaction) => transaction.id)
      );
    }

    sale.status = 'billed';
    sale.billedAt = new Date();
    sale.paymentMethod = paymentMethod;
    sale.downPaymentCents = paymentSplit.downPaymentCents;
    sale.balanceDueCents = paymentSplit.balanceDueCents;
    sale.dueDate = installments[0]?.dueDate;
    sale.installmentCount = installments.length;
    sale.transactionIds = transactionIds;
    await sale.save();
    return res.json(sale.toObject());
  } catch (error) {
    console.error(error);
    return res
      .status(400)
      .json({ message: 'Não foi possível concluir o faturamento.' });
  }
});
// Padronização retroativa autorizada por Wilquer em 14/12/2026: nas
// vendas faturadas antes da regra nova, a entrada de 50% ficou em
// aberto. Como a regra da marcenaria é 50% à vista, essas entradas
// passam a recebidas (paidAt = data do faturamento) e as notas do
// restante são padronizadas. Idempotente: roda a cada subida e só
// toca o que ainda estiver fora do padrão, com backup prévio dos
// lançamentos alterados em migration_backup_20261214_entrada.
async function standardizeLegacySaleEntries() {
  const sales = await Sale.find({ status: 'billed' }).lean();
  let entriesPaid = 0;
  let notesStandardized = 0;
  const backup = mongoose.connection.db?.collection(
    'migration_backup_20261214_entrada'
  );
  const backupOnce = async (transaction: Record<string, unknown>) => {
    if (!backup) return;
    await backup.updateOne(
      { _id: transaction._id as never },
      { $setOnInsert: { ...transaction, backedUpAt: new Date() } },
      { upsert: true }
    );
  };

  for (const sale of sales) {
    const ids = sale.transactionIds ?? [];
    let transactions = ids.length
      ? await Transaction.find({ ownerId: sale.ownerId, _id: { $in: ids } }).lean()
      : [];
    if (!transactions.length) {
      transactions = await Transaction.find({
        ownerId: sale.ownerId,
        customerId: sale.customerId,
        description: new RegExp(`venda #${sale.quoteNumber} - `),
      }).lean();
    }
    for (const transaction of transactions) {
      if (isSaleEntryTransaction(transaction.description)) {
        if (transaction.status !== 'open') continue;
        if (
          sale.downPaymentCents &&
          transaction.amountCents !== sale.downPaymentCents
        ) {
          console.warn(
            `Padronização: entrada da venda #${sale.quoteNumber} com valor divergente, ignorada.`
          );
          continue;
        }
        await backupOnce(transaction as unknown as Record<string, unknown>);
        await Transaction.updateOne(
          { _id: transaction._id, status: 'open' },
          {
            $set: {
              status: 'paid',
              paidAt: legacyEntryPaidAt(sale.billedAt, transaction.dueDate),
              notes:
                'Entrada de 50% recebida à vista no faturamento da venda; o restante vence na entrega/instalação.',
            },
          }
        );
        entriesPaid += 1;
      } else {
        const note = `Restante da venda #${sale.quoteNumber}, a receber na entrega/instalação do serviço.`;
        if (transaction.notes === note) continue;
        await backupOnce(transaction as unknown as Record<string, unknown>);
        await Transaction.updateOne(
          { _id: transaction._id },
          { $set: { notes: note } }
        );
        notesStandardized += 1;
      }
    }
  }
  if (entriesPaid || notesStandardized) {
    console.log(
      `Padronização 50/50: ${entriesPaid} entrada(s) marcada(s) como recebida(s), ${notesStandardized} nota(s) do restante padronizada(s).`
    );
  }
}

async function start() {
  const mongoUri = process.env.MONGODB_URI?.trim();
  if (process.env.NODE_ENV === 'production' && !mongoUri)
    throw new Error('MONGODB_URI deve ser configurada em produção.');
  await mongoose.connect(mongoUri ?? 'mongodb://127.0.0.1:27017/marcenaria', {
    dbName: process.env.MONGODB_DB?.trim() || undefined,
  });
  try {
    await standardizeLegacySaleEntries();
  } catch (error) {
    // Não derruba a API: a padronização tenta de novo na próxima subida.
    console.error('Padronização 50/50 falhou:', error);
  }
  app.listen(port, () => console.log(`API disponível na porta ${port}`));
}
start().catch((error) => {
  console.error('Falha ao conectar ao MongoDB:', error);
  process.exit(1);
});
