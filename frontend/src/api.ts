const API_URL = import.meta.env.VITE_API_URL ?? '/api';
export async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = localStorage.getItem('marcenaria_token');
  const response = await fetch(`${API_URL}${path}`, { ...options, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.message ?? 'Não foi possível concluir a operação.');
  return body as T;
}
export type DashboardSummary = { pendingQuotes: number; pendingQuotesCount: number; billedSales: number; receivable: number; payable: number; overdue: number; checks: number; realizedBalance: number };
