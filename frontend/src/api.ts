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
  const response = await fetch(`${API_URL}${path}`, { ...options, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers } });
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
export type DashboardSummary = { pendingQuotes: number; pendingQuotesCount: number; billedSales: number; receivable: number; payable: number; receivableNext30Days: number; payableNext30Days: number; overdue: number; checks: number; realizedBalance: number };

export function isDashboardSummary(value: unknown): value is DashboardSummary {
  if (typeof value !== 'object' || value === null) return false;
  const summary = value as Record<string, unknown>;
  return ['pendingQuotes', 'pendingQuotesCount', 'billedSales', 'receivable', 'payable', 'receivableNext30Days', 'payableNext30Days', 'overdue', 'checks', 'realizedBalance']
    .every(key => typeof summary[key] === 'number' && Number.isFinite(summary[key]));
}
