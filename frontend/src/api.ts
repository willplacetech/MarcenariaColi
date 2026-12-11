const configuredApiUrl = import.meta.env.VITE_API_URL?.trim().replace(/\/+$/, '');
const API_URL = configuredApiUrl
  ? configuredApiUrl.endsWith('/api') ? configuredApiUrl : `${configuredApiUrl}/api`
  : import.meta.env.DEV ? '/api' : '';

export class ApiError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (!API_URL) {
    throw new Error('Configure VITE_API_URL no serviço web do Render com a URL pública da API terminada em /api.');
  }

  const token = localStorage.getItem('marcenaria_token');
  const headers = new Headers(token ? { Authorization: `Bearer ${token}` } : {});
  new Headers(options.headers).forEach((value, key) => headers.set(key, value));
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const response = await fetch(`${API_URL}${path}`, { ...options, headers });
  const responseText = await response.text();
  let body: unknown;
  try {
    body = responseText ? JSON.parse(responseText) : {};
  } catch {
    throw new Error('A resposta não veio da API. Confira se VITE_API_URL aponta para o serviço backend do Render.');
  }
  if (!response.ok) {
    if (response.status === 404 && (path === '/auth/login' || path === '/auth/register')) {
      throw new ApiError('A rota de login da API não foi encontrada. Confira se VITE_API_URL aponta para o backend do Render e termine em /api.', response.status);
    }
    const message = typeof body === 'object' && body !== null && 'message' in body && typeof body.message === 'string'
      ? body.message
      : 'Não foi possível concluir a operação.';
    throw new ApiError(message, response.status);
  }
  return body as T;
}
export type DashboardForecastDay = { date: string; receivableCents: number; payableCents: number };
export type DashboardCashFlowDay = { date: string; realizedReceivableCents: number; realizedPayableCents: number; forecastReceivableCents: number; forecastPayableCents: number };
export type DashboardProjection = { days30: number; days60: number; days90: number };
export type DashboardSummary = { pendingQuotes: number; pendingQuotesCount: number; billedSales: number; receivable: number; payable: number; receivableNext30Days: number; payableNext30Days: number; forecastNext30Days?: DashboardForecastDay[]; cashFlowMonth?: DashboardCashFlowDay[]; projections?: { pendingQuotes: DashboardProjection; receivable: DashboardProjection; billedSales: DashboardProjection; payable: DashboardProjection }; overdue: number; checks: number; realizedBalance: number };

function isForecastDay(value: unknown): value is DashboardForecastDay {
  if (typeof value !== 'object' || value === null) return false;
  const day = value as Record<string, unknown>;
  const isAmount = (amount: unknown) => typeof amount === 'number' && Number.isSafeInteger(amount) && amount >= 0;
  if (typeof day.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day.date)) return false;
  const parsedDate = new Date(`${day.date}T00:00:00.000Z`);
  return !Number.isNaN(parsedDate.getTime())
    && parsedDate.toISOString().slice(0, 10) === day.date
    && isAmount(day.receivableCents)
    && isAmount(day.payableCents);
}

function isCashFlowDay(value: unknown): value is DashboardCashFlowDay {
  if (typeof value !== 'object' || value === null) return false;
  const day = value as Record<string, unknown>;
  const isAmount = (amount: unknown) => typeof amount === 'number' && Number.isSafeInteger(amount) && amount >= 0;
  if (typeof day.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day.date)) return false;
  const parsedDate = new Date(`${day.date}T00:00:00.000Z`);
  return !Number.isNaN(parsedDate.getTime())
    && parsedDate.toISOString().slice(0, 10) === day.date
    && isAmount(day.realizedReceivableCents)
    && isAmount(day.realizedPayableCents)
    && isAmount(day.forecastReceivableCents)
    && isAmount(day.forecastPayableCents);
}

export function isDashboardSummary(value: unknown): value is DashboardSummary {
  if (typeof value !== 'object' || value === null) return false;
  const summary = value as Record<string, unknown>;
  const hasValidMetrics = ['pendingQuotes', 'pendingQuotesCount', 'billedSales', 'receivable', 'payable', 'receivableNext30Days', 'payableNext30Days', 'overdue', 'checks', 'realizedBalance']
    .every(key => typeof summary[key] === 'number' && Number.isFinite(summary[key]));
  const forecast = summary.forecastNext30Days;
  const hasValidForecast = forecast === undefined || (
    Array.isArray(forecast)
    && forecast.length === 30
    && forecast.every(isForecastDay)
  );
  const cashFlow = summary.cashFlowMonth;
  const hasValidCashFlow = cashFlow === undefined || (
    Array.isArray(cashFlow)
    && cashFlow.length >= 28
    && cashFlow.length <= 31
    && cashFlow.every(isCashFlowDay)
  );
  const projections = summary.projections;
  const isProjection = (value: unknown) => {
    if (typeof value !== 'object' || value === null) return false;
    const projection = value as Record<string, unknown>;
    return ['days30', 'days60', 'days90'].every(
      key => typeof projection[key] === 'number' && Number.isFinite(projection[key])
    );
  };
  const hasValidProjections = projections === undefined || (
    typeof projections === 'object'
    && projections !== null
    && isProjection((projections as Record<string, unknown>).pendingQuotes)
    && isProjection((projections as Record<string, unknown>).receivable)
    && isProjection((projections as Record<string, unknown>).billedSales)
    && isProjection((projections as Record<string, unknown>).payable)
  );
  return hasValidMetrics && hasValidForecast && hasValidCashFlow && hasValidProjections;
}
