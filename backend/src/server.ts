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
  createBoletoFileDataUrl,
  MAX_BOLETO_FILE_SIZE_BYTES,
} from './finance/boleto-input.js';
import { parseTransactionUpdateInput } from './finance/transaction-input.js';
import { Sale } from './models/Sale.js';
import { Transaction } from './models/Transaction.js';
import { AccountPlan } from './models/AccountPlan.js';
import { CostCenter } from './models/CostCenter.js';
import { requireAuth } from './middleware/auth.js';
import { resolveOwnerId } from './utils/owner.js';

type TransactionTotalsRow = { _id: 'receivable' | 'payable'; total: number };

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
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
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
app.get('/api/health', (_req, res) =>
  res.json({ status: 'ok', service: 'marcenaria-api' })
);
app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, email, password } = req.body as Record<string, string>;
    if (!name || !email || !password || password.length < 6)
      return res
        .status(400)
        .json({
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
    return res
      .status(201)
      .json({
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
  const monthForecastStart =
    startOfToday > monthStart ? startOfToday : monthStart;
  const next30Days = new Date(startOfToday);
  next30Days.setUTCDate(next30Days.getUTCDate() + 29);
  next30Days.setUTCHours(23, 59, 59, 999);

  const [
    pendingQuotesCount,
    pendingTotals,
    billedTotals,
    transactionTotals,
    forecastRows,
    monthRealizedRows,
    monthForecastRows,
    realizedPeriodRows,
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
          dueDate: { $gte: startOfToday, $lte: next30Days },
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
          dueDate: { $gte: monthForecastStart, $lte: monthEnd },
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
    overdue: 0,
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
        { ownerId, name: 'Vendas de móveis planejados', code: '1.01', nature: 'income' },
        { ownerId, name: 'Outros serviços', code: '1.02', nature: 'income' },
        { ownerId, name: 'Materiais e insumos', code: '2.01', nature: 'expense' },
        { ownerId, name: 'Fretes e entregas', code: '2.02', nature: 'expense' },
        { ownerId, name: 'Despesas administrativas', code: '2.03', nature: 'expense' },
        { ownerId, name: 'Impostos e taxas', code: '2.04', nature: 'expense' },
      ]);
      plans = await AccountPlan.find({ ownerId, active: true }).sort({ code: 1 }).lean();
    }
    await CompanySettings.updateOne({ ownerId }, { $set: { accountPlansInitialized: true } }, { upsert: true });
  }
  return res.json(plans);
});
app.post('/api/account-plans', requireAuth, async (req, res, next) => {
  try {
    const ownerId = await resolveOwnerId((req as any).userId as string);
    const { name, code, nature } = req.body as Record<string, unknown>;
    if (
      typeof name !== 'string' || !name.trim() ||
      typeof code !== 'string' || !code.trim() ||
      !['income', 'expense'].includes(String(nature))
    )
      return res
        .status(400)
        .json({ message: 'Nome, código e natureza são obrigatórios.' });
    const plan = await AccountPlan.create({ ownerId, name: name.trim(), code: code.trim(), nature });
    await CompanySettings.updateOne({ ownerId }, { $set: { accountPlansInitialized: true } }, { upsert: true });
    return res.status(201).json(plan);
  } catch (error) {
    if (isDuplicateKeyError(error))
      return res.status(409).json({ message: 'Já existe um plano de contas com esse código.' });
    return next(error);
  }
});
app.put('/api/account-plans/:id', requireAuth, async (req, res, next) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const { name, code, nature } = req.body as Record<string, unknown>;
  if (
    typeof name !== 'string' || !name.trim() ||
    typeof code !== 'string' || !code.trim() ||
    !['income', 'expense'].includes(String(nature))
  ) return res.status(400).json({ message: 'Nome, código e natureza são obrigatórios.' });

  const current = await AccountPlan.findOne({ _id: req.params.id, ownerId, active: true }).lean();
  if (!current) return res.status(404).json({ message: 'Plano de contas não encontrado.' });
  const isReferenced = await Transaction.exists({ ownerId, accountId: String(current._id) });
  if (isReferenced && (current.code !== code.trim() || current.nature !== nature))
    return res.status(409).json({ message: 'Código e natureza não podem ser alterados enquanto o plano estiver vinculado a lançamentos.' });
  try {
    const plan = await AccountPlan.findOneAndUpdate(
      { _id: req.params.id, ownerId, active: true },
      { $set: { name: name.trim(), code: code.trim(), nature } },
      { new: true, runValidators: true }
    );
    return plan ? res.json(plan) : res.status(404).json({ message: 'Plano de contas não encontrado.' });
  } catch (error) {
    if (isDuplicateKeyError(error))
      return res.status(409).json({ message: 'Já existe um plano de contas com esse código.' });
    return next(error);
  }
});
app.delete('/api/account-plans/:id', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const plan = await AccountPlan.findOne({ _id: req.params.id, ownerId, active: true }).select('_id').lean();
  if (!plan) return res.status(404).json({ message: 'Plano de contas não encontrado.' });
  if (await Transaction.exists({ ownerId, accountId: String(plan._id) }))
    return res.status(409).json({ message: 'Este plano está vinculado a lançamentos e não pode ser excluído.' });
  await AccountPlan.deleteOne({ _id: plan._id, ownerId });
  await CompanySettings.updateOne({ ownerId }, { $set: { accountPlansInitialized: true } }, { upsert: true });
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
      centers = await CostCenter.find({ ownerId, active: true }).sort({ code: 1 }).lean();
    }
    await CompanySettings.updateOne({ ownerId }, { $set: { costCentersInitialized: true } }, { upsert: true });
  }
  return res.json(centers);
});
app.post('/api/cost-centers', requireAuth, async (req, res, next) => {
  try {
    const ownerId = await resolveOwnerId((req as any).userId as string);
    const { name, code } = req.body as Record<string, unknown>;
    if (typeof name !== 'string' || !name.trim() || typeof code !== 'string' || !code.trim())
      return res
        .status(400)
        .json({ message: 'Nome e código são obrigatórios.' });
    const center = await CostCenter.create({ ownerId, name: name.trim(), code: code.trim() });
    await CompanySettings.updateOne({ ownerId }, { $set: { costCentersInitialized: true } }, { upsert: true });
    return res.status(201).json(center);
  } catch (error) {
    if (isDuplicateKeyError(error))
      return res.status(409).json({ message: 'Já existe um centro de custo com esse código.' });
    return next(error);
  }
});
app.put('/api/cost-centers/:id', requireAuth, async (req, res, next) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const { name, code } = req.body as Record<string, unknown>;
  if (typeof name !== 'string' || !name.trim() || typeof code !== 'string' || !code.trim())
    return res.status(400).json({ message: 'Nome e código são obrigatórios.' });

  const current = await CostCenter.findOne({ _id: req.params.id, ownerId, active: true }).lean();
  if (!current) return res.status(404).json({ message: 'Centro de custo não encontrado.' });
  if (await Transaction.exists({ ownerId, costCenterId: String(current._id) }) && current.code !== code.trim())
    return res.status(409).json({ message: 'O código não pode ser alterado enquanto o centro estiver vinculado a lançamentos.' });
  try {
    const center = await CostCenter.findOneAndUpdate(
      { _id: req.params.id, ownerId, active: true },
      { $set: { name: name.trim(), code: code.trim() } },
      { new: true, runValidators: true }
    );
    return center ? res.json(center) : res.status(404).json({ message: 'Centro de custo não encontrado.' });
  } catch (error) {
    if (isDuplicateKeyError(error))
      return res.status(409).json({ message: 'Já existe um centro de custo com esse código.' });
    return next(error);
  }
});
app.delete('/api/cost-centers/:id', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const center = await CostCenter.findOne({ _id: req.params.id, ownerId, active: true }).select('_id').lean();
  if (!center) return res.status(404).json({ message: 'Centro de custo não encontrado.' });
  if (await Transaction.exists({ ownerId, costCenterId: String(center._id) }))
    return res.status(409).json({ message: 'Este centro de custo está vinculado a lançamentos e não pode ser excluído.' });
  await CostCenter.deleteOne({ _id: center._id, ownerId });
  await CompanySettings.updateOne({ ownerId }, { $set: { costCentersInitialized: true } }, { upsert: true });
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
    return res.status(400).json({ message: 'Informe tipo, descrição, valor e vencimento válidos.' });

  const current = await Transaction.findOne({ _id: req.params.id, ownerId }).select('_id status').lean();
  if (!current) return res.status(404).json({ message: 'Lançamento não encontrado.' });
  if (current.status !== 'open')
    return res.status(409).json({ message: 'Somente lançamentos em aberto podem ser editados.' });
  if (await Sale.exists({ ownerId, transactionIds: String(current._id) }))
    return res.status(409).json({ message: 'Este lançamento foi gerado por uma venda e deve ser alterado pelo faturamento.' });

  if (input.accountId) {
    const account = await AccountPlan.findOne({
      _id: input.accountId,
      ownerId,
      active: true,
      nature: input.type === 'receivable' ? 'income' : 'expense',
    }).select('_id').lean();
    if (!account)
      return res.status(400).json({ message: 'Selecione um plano de contas ativo compatível com o tipo do lançamento.' });
  }
  if (input.costCenterId && !await CostCenter.exists({ _id: input.costCenterId, ownerId, active: true }))
    return res.status(400).json({ message: 'O centro de custo selecionado não está disponível.' });
  if (input.customerId && !await Customer.exists({ _id: input.customerId, ownerId }))
    return res.status(400).json({ message: 'O cliente selecionado não foi encontrado.' });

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
    : res.status(409).json({ message: 'O lançamento não está mais disponível para edição.' });
});
app.delete('/api/transactions/:id', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const transaction = await Transaction.findOne({ _id: req.params.id, ownerId }).select('_id status').lean();
  if (!transaction) return res.status(404).json({ message: 'Lançamento não encontrado.' });
  if (transaction.status !== 'open')
    return res.status(409).json({ message: 'Somente lançamentos em aberto podem ser excluídos.' });
  if (await Sale.exists({ ownerId, transactionIds: String(transaction._id) }))
    return res.status(409).json({ message: 'Este lançamento foi gerado por uma venda e não pode ser excluído.' });
  await Transaction.deleteOne({ _id: transaction._id, ownerId, status: 'open' });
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
      return res
        .status(400)
        .json({
          message: 'Tipo, descrição, valor e vencimento são obrigatórios.',
        });

    const existingTransaction = await Transaction.findOne({
      ownerId,
      description: String(description).trim(),
      amountCents: Number(amountCents),
      dueDate: new Date(String(dueDate)),
    }).lean();
    if (existingTransaction) {
      return res
        .status(409)
        .json({ message: 'Já existe um lançamento com esta descrição, valor e data de vencimento.' });
    }

    const normalizedRecurrence =
      recurrence === 'monthly' || recurrence === 'yearly' ? recurrence : 'none';
    if (normalizedRecurrence === 'none') {
      return res
        .status(201)
        .json(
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
app.post('/api/transactions/read-boleto', requireAuth, parseBoletoUpload, async (req, res) => {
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
    return res.json({
      description: '',
      amount: null,
      dueDate: null,
      diagnostic: `Arquivo processado com sucesso: ${file.originalname} (${file.mimetype}), tamanho: ${Math.round(file.size / 1024)}KB. Preencha os dados manualmente.`,
    });
  } catch (error) {
    const err = error instanceof Error ? error : new Error('Erro desconhecido');
    return res.status(400).json({ message: err.message || 'Erro ao processar boleto.' });
  }
});
function isValidMimoApiKey(provided: unknown): boolean {
  const expected = process.env.MIMO_API_KEY?.trim();
  if (!expected || typeof provided !== 'string' || !provided) return false;
  const providedBuffer = Buffer.from(provided);
  const expectedBuffer = Buffer.from(expected);
  if (providedBuffer.length !== expectedBuffer.length) return false;
  return crypto.timingSafeEqual(providedBuffer, expectedBuffer);
}

// Endpoint da integração com a Mimo: o cliente fotografa o boleto, a Mimo
// lê os dados da foto e envia aqui para criar o lançamento "a pagar".
// Autenticação por chave de integração (X-Api-Key), não por JWT de usuário.
app.post('/api/integrations/mimo/boleto', async (req, res) => {
  if (!process.env.MIMO_API_KEY?.trim())
    return res
      .status(503)
      .json({ message: 'Integração com a Mimo não configurada.' });
  if (!isValidMimoApiKey(req.headers['x-api-key']))
    return res
      .status(401)
      .json({ message: 'Chave de integração inválida.' });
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
    const description = String(body.description ?? '').trim();
    const amountCents =
      typeof body.amountCents === 'number'
        ? body.amountCents
        : typeof body.amount === 'number'
          ? Math.round(body.amount * 100)
          : Number.NaN;
    const dueDateText =
      typeof body.dueDate === 'string' ? body.dueDate : '';
    const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(dueDateText)
      ? new Date(`${dueDateText}T00:00:00.000Z`)
      : new Date(Number.NaN);
    const validDate =
      !Number.isNaN(dueDate.getTime()) &&
      dueDate.toISOString().slice(0, 10) === dueDateText;
    const paymentMethod = [
      'pix',
      'boleto',
      'transfer',
      'cash',
      'card',
      'other',
    ].includes(String(body.paymentMethod ?? ''))
      ? String(body.paymentMethod)
      : 'boleto';
    if (
      !description ||
      !Number.isSafeInteger(amountCents) ||
      amountCents <= 0 ||
      !validDate
    )
      return res.status(400).json({
        message: 'Informe descrição, valor e vencimento (AAAA-MM-DD) válidos.',
      });
    const transaction = await Transaction.create({
      ownerId: await resolveOwnerId(String(owner._id)),
      type: 'payable',
      description,
      amountCents,
      dueDate,
      notes: typeof body.notes === 'string' ? body.notes.trim() : '',
      accountId:
        typeof body.accountId === 'string' ? body.accountId.trim() : '',
      costCenterId:
        typeof body.costCenterId === 'string' ? body.costCenterId.trim() : '',
      contactName:
        typeof body.contactName === 'string' ? body.contactName.trim() : '',
      customerId: '',
      paymentMethod,
      recurrence: 'none',
    });
    return res.status(201).json(transaction);
  } catch {
    return res
      .status(400)
      .json({ message: 'Não foi possível cadastrar o lançamento.' });
  }
});
// TEMPORÁRIO — endpoint de migração de base única (08/12/2026).
// Unifica os dados de dois usuários: move todos os documentos do usuário
// secundário para o dono principal, aponta o secundário para a base do
// principal (sharedOwnerId) e faz backup antes de qualquer escrita.
// Deve ser REMOVIDO do código após a migração ser confirmada.
// Não usa JWT: a guarda é o header x-migration-key, comparado com a
// variável MIMO_API_KEY (a mesma chave da integração com a Mimo).
app.post('/api/integrations/mimo/migrate-unify', async (req, res) => {
  if (!process.env.MIMO_API_KEY?.trim())
    return res
      .status(503)
      .json({ message: 'Integração com a Mimo não configurada.' });
  if (!isValidMimoApiKey(req.headers['x-migration-key']))
    return res
      .status(401)
      .json({ message: 'Chave de migração inválida.' });
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const principalEmail = String(body.principalEmail ?? '')
      .toLowerCase()
      .trim();
    const secondaryEmail = String(body.secondaryEmail ?? '')
      .toLowerCase()
      .trim();
    if (!principalEmail || !secondaryEmail)
      return res
        .status(400)
        .json({ message: 'Informe principalEmail e secondaryEmail.' });
    if (principalEmail === secondaryEmail)
      return res
        .status(400)
        .json({ message: 'Os e-mails precisam ser diferentes.' });
    const principal = await User.findOne({ email: principalEmail });
    if (!principal)
      return res.status(404).json({
        message: `Conta não encontrada para o e-mail ${principalEmail}.`,
      });
    const secondary = await User.findOne({ email: secondaryEmail });
    if (!secondary)
      return res.status(404).json({
        message: `Conta não encontrada para o e-mail ${secondaryEmail}.`,
      });
    const principalId = String(principal._id);
    const secondaryId = String(secondary._id);

    const db = mongoose.connection.db;
    if (!db)
      return res
        .status(500)
        .json({ message: 'Banco de dados indisponível.' });
    const backupCollection = db.collection('migration_backup_20261208');

    type ScopedModel = { name: string; model: mongoose.Model<any> };
    const scoped: ScopedModel[] = [
      { name: 'Transaction', model: Transaction },
      { name: 'Appointment', model: Appointment },
      { name: 'Customer', model: Customer },
      { name: 'Quote', model: Quote },
      { name: 'Sale', model: Sale },
      { name: 'AccountPlan', model: AccountPlan },
      { name: 'CostCenter', model: CostCenter },
      { name: 'CompanySettings', model: CompanySettings },
    ];
    const warning =
      'Endpoint TEMPORÁRIO de migração (08/12/2026). Remova-o do código após confirmar a unificação.';

    // Idempotência: se já existe backup desses dois usuários, o secundário
    // já não tem nenhum documento e o sharedOwnerId dele já aponta para o
    // principal, a migração já foi feita — não reescreve nada.
    const alreadyBackedUp = await backupCollection.countDocuments({
      ownerId: { $in: [principalId, secondaryId] },
    });
    const secondaryRemaining = (
      await Promise.all(
        scoped.map(({ model }) =>
          model.countDocuments({ ownerId: secondaryId })
        )
      )
    ).reduce((total, count) => total + count, 0);
    if (
      alreadyBackedUp > 0 &&
      secondaryRemaining === 0 &&
      secondary.sharedOwnerId?.trim() === principalId
    ) {
      const summary: Record<
        string,
        { backedUp: number; principal: number; secondary: number }
      > = {};
      for (const { name, model } of scoped) {
        const [backedUp, principalCount, secondaryCount] = await Promise.all([
          backupCollection.countDocuments({
            collection: name,
            ownerId: { $in: [principalId, secondaryId] },
          }),
          model.countDocuments({ ownerId: principalId }),
          model.countDocuments({ ownerId: secondaryId }),
        ]);
        summary[name] = {
          backedUp,
          principal: principalCount,
          secondary: secondaryCount,
        };
      }
      return res.json({
        alreadyDone: true,
        principal: { email: principalEmail, userId: principalId },
        secondary: { email: secondaryEmail, userId: secondaryId },
        collections: summary,
        warning,
      });
    }

    type CollectionReport = {
      backedUp: number;
      moved: number;
      deleted: number;
    };
    const report: Record<string, CollectionReport> = {};
    for (const { name } of scoped) {
      report[name] = { backedUp: 0, moved: 0, deleted: 0 };
    }

    // 1. BACKUP: cópia completa dos documentos dos dois usuários, antes
    // de qualquer escrita ou exclusão.
    const backedUpAt = new Date();
    for (const { name, model } of scoped) {
      const docs = await model
        .find({ ownerId: { $in: [principalId, secondaryId] } })
        .lean();
      if (docs.length > 0) {
        await backupCollection.insertMany(
          docs.map((doc) => ({
            collection: name,
            ownerId: String(
              (doc as { ownerId?: unknown }).ownerId ?? ''
            ),
            doc,
            backedUpAt,
          }))
        );
      }
      report[name].backedUp = docs.length;
    }

    // 2. DEDUPLICAÇÃO (antes de mover o que é do secundário).
    // AccountPlan e CostCenter: índice único { ownerId, code }. Se o
    // principal já tem o mesmo code, apaga o do secundário (fica o do
    // principal). Os demais serão movidos no passo 3.
    for (const { name, model } of [
      { name: 'AccountPlan', model: AccountPlan as mongoose.Model<any> },
      { name: 'CostCenter', model: CostCenter as mongoose.Model<any> },
    ]) {
      const principalCodeDocs = (await model
        .find({ ownerId: principalId })
        .select('code')
        .lean()) as unknown as { code: string }[];
      const principalCodes = new Set(
        principalCodeDocs.map((item) => item.code)
      );
      const duplicates = await model
        .find({
          ownerId: secondaryId,
          code: { $in: [...principalCodes] },
        })
        .select('_id')
        .lean();
      if (duplicates.length > 0) {
        await model.deleteMany({
          _id: {
            $in: duplicates.map(
              (item: { _id: unknown }) => item._id
            ),
          },
        });
        report[name].deleted += duplicates.length;
      }
    }

    // Quote: índice único { ownerId, number }. Orçamento do secundário
    // com número já usado pelo principal é renumerado para
    // (maior number do principal + 1), e a Sale ligada a ele acompanha o
    // novo número em quoteNumber.
    const principalNumbers = new Set(
      (
        await Quote.find({ ownerId: principalId })
          .select('number')
          .lean()
      ).map((quote) => quote.number)
    );
    let maxNumber =
      principalNumbers.size > 0 ? Math.max(...principalNumbers) : 0;
    const renumberedQuotes: {
      quoteId: string;
      oldNumber: number;
      newNumber: number;
    }[] = [];
    const secondaryQuotes = await Quote.find({ ownerId: secondaryId })
      .select('_id number')
      .lean();
    for (const quote of secondaryQuotes) {
      if (!principalNumbers.has(quote.number)) continue;
      maxNumber += 1;
      const newNumber = maxNumber;
      await Quote.updateOne(
        { _id: quote._id },
        { $set: { number: newNumber } }
      );
      await Sale.updateMany(
        { quoteId: String(quote._id) },
        { $set: { quoteNumber: newNumber } }
      );
      principalNumbers.add(newNumber);
      renumberedQuotes.push({
        quoteId: String(quote._id),
        oldNumber: quote.number,
        newNumber,
      });
    }

    // CompanySettings: ownerId único. Mantém o documento do principal e
    // apaga o do secundário, sem mesclar campos.
    const secondarySettings = await CompanySettings.findOne({
      ownerId: secondaryId,
    })
      .select('_id')
      .lean();
    if (secondarySettings) {
      await CompanySettings.deleteOne({ _id: secondarySettings._id });
      report.CompanySettings.deleted += 1;
    }

    // 3. MOVER: tudo o que sobrou do secundário passa para o principal.
    for (const { name, model } of scoped) {
      const result = await model.updateMany(
        { ownerId: secondaryId },
        { $set: { ownerId: principalId } }
      );
      report[name].moved = result.modifiedCount;
    }

    // 4. Apontar o secundário para a base do principal. O sharedOwnerId
    // do principal não é alterado.
    secondary.sharedOwnerId = principalId;
    await secondary.save();

    return res.json({
      alreadyDone: false,
      principal: { email: principalEmail, userId: principalId },
      secondary: { email: secondaryEmail, userId: secondaryId },
      collections: report,
      renumberedQuotes,
      warning,
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : 'Erro ao executar a migração.';
    return res.status(500).json({ message });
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
      return res
        .status(response.status === 404 ? 404 : 502)
        .json({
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
  return res.json({ quotes, sales, transactions });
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
  const customer = await Customer.findOne({ _id: req.params.id, ownerId }).select('_id name').lean();
  if (!customer) return res.status(404).json({ message: 'Cliente não encontrado.' });
  const customerId = String(customer._id);
  const [quote, sale, transaction, appointment] = await Promise.all([
    Quote.exists({ ownerId, customerId }),
    Sale.exists({ ownerId, customerId }),
    Transaction.exists({ ownerId, $or: [{ customerId }, { contactName: customer.name }] }),
    Appointment.exists({ ownerId, customerId }),
  ]);
  if (quote || sale || transaction || appointment)
    return res.status(409).json({ message: 'Este cliente tem histórico vinculado. Remova os registros relacionados antes de excluí-lo.' });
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
  const maskKey = (key: string) => key ? `${key.slice(0, 7)}...${key.slice(-4)}` : '';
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
    return res.status(400).json({ message: 'Selecione um provedor de IA válido.' });
  if (apiKey && provider === 'openai' && !apiKey.startsWith('sk-'))
    return res.status(400).json({ message: 'A chave da OpenAI parece inválida.' });
  if (apiKey.length > 512)
    return res.status(400).json({ message: 'A chave da IA excede o tamanho permitido.' });
  const keyField = provider === 'gemini' ? 'geminiApiKeyEncrypted' : 'openAiApiKeyEncrypted';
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
  const maskKey = (key: string) => key ? `${key.slice(0, 7)}...${key.slice(-4)}` : '';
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
    return res
      .status(400)
      .json({
        message:
          'Informe cliente, título e data e hora válidos para o agendamento.',
      });
  const customer = await Customer.findOne({ _id: input.customerId, ownerId })
    .select('_id name')
    .lean();
  if (!customer)
    return res.status(404).json({ message: 'Cliente não encontrado.' });
  return res
    .status(201)
    .json(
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
    return res
      .status(400)
      .json({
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
    return res
      .status(201)
      .json(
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
    : res
        .status(404)
        .json({
          message: 'Orçamento não encontrado ou não pode mais ser editado.',
        });
});
app.delete('/api/quotes/:id', requireAuth, async (req, res) => {
  const ownerId = await resolveOwnerId((req as any).userId as string);
  const quote = await Quote.findOne({ _id: req.params.id, ownerId }).select('_id status').lean();
  if (!quote) return res.status(404).json({ message: 'Orçamento não encontrado.' });
  if (quote.status === 'approved' || await Sale.exists({ ownerId, quoteId: String(quote._id) }))
    return res.status(409).json({ message: 'Orçamentos aprovados ou vinculados a uma venda não podem ser excluídos.' });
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
    : res
        .status(404)
        .json({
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
  return res.json(await Sale.find({ ownerId }).sort({ createdAt: -1 }).lean());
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
      return res
        .status(400)
        .json({
          message: 'A entrada deve corresponder a 50% do total da venda.',
        });
    }
    const parsedInstallmentCount = Number(installmentCount);
    if (
      !Number.isInteger(parsedInstallmentCount) ||
      parsedInstallmentCount < 1 ||
      parsedInstallmentCount > 120
    ) {
      return res
        .status(400)
        .json({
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
      return res
        .status(400)
        .json({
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
    const entryDueDate = new Date();
    const entryTransaction = await Transaction.create({
      ownerId,
      type: 'receivable',
      description: `Entrada 50% venda #${sale.quoteNumber} - ${sale.customerName}`,
      amountCents: paymentSplit.downPaymentCents,
      dueDate: entryDueDate,
      status: 'open',
      accountId: incomeAccount?._id.toString(),
      customerId: sale.customerId,
      contactName: sale.customerName,
      paymentMethod,
      notes:
        'Entrada de 50% lançada no faturamento da venda, com vencimento na data do faturamento.',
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
          notes: `Parcela gerada automaticamente pelo faturamento da venda #${sale.quoteNumber}.`,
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
async function start() {
  const mongoUri = process.env.MONGODB_URI?.trim();
  if (process.env.NODE_ENV === 'production' && !mongoUri)
    throw new Error('MONGODB_URI deve ser configurada em produção.');
  await mongoose.connect(mongoUri ?? 'mongodb://127.0.0.1:27017/marcenaria', {
    dbName: process.env.MONGODB_DB?.trim() || undefined,
  });
  app.listen(port, () => console.log(`API disponível na porta ${port}`));
}
start().catch((error) => {
  console.error('Falha ao conectar ao MongoDB:', error);
  process.exit(1);
});
