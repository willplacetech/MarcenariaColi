import { useEffect, useState } from 'react';
import { ArrowRight, Bell, BriefcaseBusiness, Building2, CheckCircle2, ChevronRight, CircleDollarSign, FileText, LayoutDashboard, LogOut, MapPin, Menu, Pencil, Plus, Receipt, Search, Send, Settings, Trash2, Users, WalletCards, X } from 'lucide-react';
import { ApiError, DashboardSummary, isDashboardSummary, request } from './api';
import DashboardCalendar, { type CalendarFilter } from './DashboardCalendar';

type Page = 'dashboard' | 'quotes' | 'sales' | 'finance' | 'customers' | 'settings';
const emptyProjection = { days30: 0, days60: 0, days90: 0 };
const empty: DashboardSummary = { pendingQuotes: 0, pendingQuotesCount: 0, billedSales: 0, receivable: 0, payable: 0, receivableNext30Days: 0, payableNext30Days: 0, forecastNext30Days: [], cashFlowMonth: [], projections: { pendingQuotes: emptyProjection, receivable: emptyProjection, billedSales: emptyProjection, payable: emptyProjection }, overdue: 0, checks: 0, realizedBalance: 0 };
const nav: { id: Page; label: string; icon: typeof LayoutDashboard }[] = [{ id: 'dashboard', label: 'Visão geral', icon: LayoutDashboard }, { id: 'quotes', label: 'Orçamentos', icon: FileText }, { id: 'sales', label: 'Vendas', icon: BriefcaseBusiness }, { id: 'finance', label: 'Financeiro', icon: WalletCards }, { id: 'customers', label: 'Clientes', icon: Users }, { id: 'settings', label: 'Configurações', icon: Settings }];
const money = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : '—';
type Customer = { _id: string; type: 'individual' | 'company'; name: string; document?: string; phone?: string; whatsapp?: string; email?: string; zipCode?: string; address?: string; number?: string; complement?: string; neighborhood?: string; city?: string; state?: string; notes?: string };
type CompanySettings = { tradeName: string; legalName?: string; document?: string; phone?: string; email?: string; address?: string; pixKey?: string; bankDetails?: string; quoteIntro?: string; quoteThanks?: string; warrantyText?: string; defaultPaymentTerms?: string; defaultDeliveryTime?: string; defaultQuoteValidityDays: number; generalNotes?: string; logoDataUrl?: string };
type AiProvider = 'openai' | 'gemini';
type AiProviderConfig = { configured: boolean; masked: string };
type AiSettings = { provider: AiProvider; providers: Record<AiProvider, AiProviderConfig> };
type QuoteItem = { description: string; quantity: number; unit: string; unitPriceCents: number; totalCents: number; unitPriceInput?: string }; type QuoteEnvironment = { name: string; items: QuoteItem[] };
type Quote = { _id: string; number: number; customerId: string; customerName: string; projectDescription?: string; environment?: string; environments?: QuoteEnvironment[]; environmentsEnabled?: boolean; items: QuoteItem[]; subtotalCents: number; discountCents: number; discountPercent: number; finalCents: number; deliveryTime?: string; paymentTerms?: string; validityDays: number; notes?: string; status: string; issueDate: string; sentAt?: string; city?: string; state?: string };
type QuoteFollowUp = { _id: string; number: number; customerId: string; customerName: string; finalCents: number; sentAt: string; phone?: string; whatsapp?: string };
type Sale = { _id: string; quoteNumber: number; quoteId: string; customerName: string; totalCents: number; status: 'pending_billing' | 'billed' | 'cancelled'; approvedAt: string; billedAt?: string; paymentMethod?: string; downPaymentCents?: number; balanceDueCents?: number; dueDate?: string; installmentCount?: number; openBalanceCents?: number; receivedCents?: number; settled?: boolean };
type Transaction = { _id: string; customerId?: string; type: 'receivable' | 'payable'; description: string; amountCents: number; dueDate: string; status: 'open' | 'paid' | 'cancelled'; notes?: string; paidAt?: string; accountId?: string; costCenterId?: string; contactName?: string; paymentMethod?: string; recurrence?: 'none' | 'monthly' | 'yearly'; recurrenceCount?: number; recurrenceIndex?: number };
type CustomerHistory = { quotes: Quote[]; sales: Sale[]; transactions: Transaction[] };
type AccountPlan = { _id: string; name: string; code: string; nature: 'income' | 'expense' };
type CostCenter = { _id: string; name: string; code: string };
type CatalogEditor = { kind: 'account' | 'center'; _id?: string; name: string; code: string; nature: 'income' | 'expense' };

function whatsappLink(number: string, message: string) {
  let digits = number.replace(/\D/g, '');
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
  if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
  if (bytes >= 1024) return (bytes / 1024).toFixed(2) + ' KB';
  return bytes + ' B';
}

function quoteWhatsAppMessage(quote: Quote) {
  const items = quote.items.map(item => `• ${item.description} — ${item.quantity} ${item.unit}: ${money(item.totalCents / 100)}`);
  return [
    `Olá, ${quote.customerName}! Segue o orçamento #${quote.number} da Coli Marcenaria.`,
    quote.projectDescription ? `Projeto: ${quote.projectDescription}` : '',
    '',
    'Itens do orçamento:',
    ...items,
    '',
    `Subtotal: ${money(quote.subtotalCents / 100)}`,
    quote.discountCents > 0 ? `Desconto: ${money(quote.discountCents / 100)}` : '',
    `Total: ${money(quote.finalCents / 100)}`,
    `Validade: ${quote.validityDays} dias`,
    quote.deliveryTime ? `Prazo de entrega: ${quote.deliveryTime}` : '',
    quote.paymentTerms ? `Condições de pagamento: ${quote.paymentTerms}` : '',
    '',
    'Fico à disposição para conversarmos sobre os detalhes!',
  ].filter(Boolean).join('\n');
}

function Auth({ onLogin }: { onLogin: () => void }) {
  const [register, setRegister] = useState(false), [email, setEmail] = useState(''), [password, setPassword] = useState(''), [name, setName] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) { e.preventDefault(); setBusy(true); setError(''); try { const body = register ? { name, email, password } : { email, password }; const result = await request<{ token: string }>(register ? '/auth/register' : '/auth/login', { method: 'POST', body: JSON.stringify(body) }); localStorage.setItem('marcenaria_token', result.token); onLogin(); } catch (e) { setError(e instanceof Error ? e.message : 'Erro ao entrar.'); } finally { setBusy(false); } }
  return <main className="auth-shell"><section className="auth-brand"><img className="auth-logo" src="/coli-marcenaria.jpg" alt="Logo Coli Marcenaria" /><p className="eyebrow">GESTÃO SIMPLES</p><h1>Seu trabalho,<br /><em>bem organizado.</em></h1><p>Orçamentos, vendas e financeiro em um só lugar para sua marcenaria.</p></section><form className="auth-card" onSubmit={submit}><div className="brand-line"><span className="brand-dot" /> Coli Marcenaria</div><h2>{register ? 'Crie seu acesso' : 'Bem-vindo de volta'}</h2><p className="muted">{register ? 'Cadastre o administrador principal.' : 'Entre para acompanhar seu negócio.'}</p>{register && <label>Nome<input value={name} onChange={e => setName(e.target.value)} required /></label>}<label>E-mail<input type="email" value={email} onChange={e => setEmail(e.target.value)} required /></label><label>Senha<input type="password" minLength={6} value={password} onChange={e => setPassword(e.target.value)} required /></label>{error && <div className="error">{error}</div>}<button className="primary full" disabled={busy}>{busy ? 'Aguarde...' : register ? 'Criar acesso' : 'Entrar'} <ArrowRight size={17} /></button><button type="button" className="link-button" onClick={() => setRegister(!register)}>{register ? 'Já tenho uma conta' : 'Primeiro acesso? Criar conta'}</button><p className="muted"><a href="/privacidade.html">Política de Privacidade</a> · <a href="/termos.html">Termos de Uso</a></p></form></main>;
}

function LogoMark({ small = false }: { small?: boolean }) { const [logo, setLogo] = useState(() => localStorage.getItem('coli_logo') || '/coli-marcenaria.jpg'); useEffect(() => { const refresh = () => setLogo(localStorage.getItem('coli_logo') || '/coli-marcenaria.jpg'); window.addEventListener('storage', refresh); return () => window.removeEventListener('storage', refresh); }, []); return <img className={small ? 'brand-logo small' : 'brand-logo'} src={logo} alt="Logo da Coli Marcenaria" />; }

const newQuoteItem = (): QuoteItem => ({ description: '', quantity: 1, unit: 'un', unitPriceCents: 0, totalCents: 0, unitPriceInput: '' }); const newQuoteEnvironment = (name = 'Quarto'): QuoteEnvironment => ({ name, items: [newQuoteItem()] });
function QuotesPage() {
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [companySettings, setCompanySettings] = useState<CompanySettings>({ tradeName: 'Coli Marcenaria', defaultQuoteValidityDays: 10 });
  const [open, setOpen] = useState(false);
  const [selectedQuoteIds, setSelectedQuoteIds] = useState<Set<string>>(new Set());
  const [editingQuoteId, setEditingQuoteId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [whatsappQuote, setWhatsappQuote] = useState<Quote | null>(null);
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [whatsappOpened, setWhatsappOpened] = useState(false);
  const [whatsappBusy, setWhatsappBusy] = useState(false);
  const [whatsappError, setWhatsappError] = useState('');
  const [quickCustomerOpen, setQuickCustomerOpen] = useState(false);
  const [quickCustomer, setQuickCustomer] = useState({ name: '', document: '', phone: '', whatsapp: '', email: '' });
  const [quickCustomerBusy, setQuickCustomerBusy] = useState(false);
  const [form, setForm] = useState({ customerId: '', customerName: '', projectDescription: '', environments: [newQuoteEnvironment()], discountPercent: 0, deliveryTime: '', paymentTerms: '', validityDays: 10, notes: '', city: '', state: '', environmentsEnabled: true });
  const subtotal = form.environments.reduce((total, environment) => total + environment.items.reduce((sum, item) => sum + item.totalCents, 0), 0);
  const discountCents = Math.round(subtotal * (Number(form.discountPercent) / 100));
  const finalCents = subtotal - discountCents;

  async function load() {
    const [quoteData, customerData, settings] = await Promise.all([request<Quote[]>('/quotes'), request<Customer[]>('/customers'), request<CompanySettings>('/settings/company')]);
    setQuotes(quoteData);
    setCustomers(customerData);
    setCompanySettings(settings);
  }
  useEffect(() => { load().catch((cause) => setError(cause instanceof Error ? cause.message : 'Erro ao carregar orcamentos.')); }, []);

  function reset() {
    setEditingQuoteId(null);
    setForm({ customerId: '', customerName: '', projectDescription: '', environments: [newQuoteEnvironment()], discountPercent: 0, deliveryTime: companySettings.defaultDeliveryTime ?? '', paymentTerms: companySettings.defaultPaymentTerms ?? '', validityDays: companySettings.defaultQuoteValidityDays ?? 10, notes: '', city: '', state: '', environmentsEnabled: true });
    setError('');
    setOpen(true);
  }

  function editQuote(quote: Quote) {
    const sourceEnvironments = quote.environments?.length ? quote.environments : [{ name: quote.environment || 'Qualquer', items: quote.items }];
    const environments = quote.environmentsEnabled === false
      ? [{ name: 'Qualquer', items: sourceEnvironments.flatMap((environment) => environment.items) }]
      : sourceEnvironments;
    setEditingQuoteId(quote._id);
    setForm({ customerId: quote.customerId, customerName: quote.customerName, projectDescription: quote.environmentsEnabled === false ? 'Qualquer' : quote.projectDescription ?? '', environments: environments.map((environment) => ({ ...environment, items: environment.items.map((item) => ({ ...item, unitPriceInput: (item.unitPriceCents / 100).toFixed(2).replace('.', ',') })) })), discountPercent: quote.discountPercent ?? 0, deliveryTime: quote.deliveryTime ?? '', paymentTerms: quote.paymentTerms ?? '', validityDays: quote.validityDays ?? 10, notes: quote.notes ?? '', city: quote.city ?? '', state: quote.state ?? '', environmentsEnabled: quote.environmentsEnabled !== false });
    setError('');
    setOpen(true);
  }

  function updateItem(environmentIndex: number, itemIndex: number, key: keyof QuoteItem, value: string) {
    setForm((current) => {
      const environments = [...current.environments];
      const items = [...environments[environmentIndex].items];
      const previous = items[itemIndex];
      const numericValue = Number(value.replace(',', '.'));
      const updated = key === 'unitPriceCents'
        ? { ...previous, unitPriceInput: value, unitPriceCents: Number.isFinite(numericValue) ? Math.round(numericValue * 100) : 0 }
        : { ...previous, [key]: key === 'quantity' ? Number(value) : value };
      updated.totalCents = Math.round(Number(updated.quantity) * Number(updated.unitPriceCents));
      items[itemIndex] = updated as QuoteItem;
      environments[environmentIndex] = { ...environments[environmentIndex], items };
      return { ...current, environments };
    });
  }

  function removeItem(environmentIndex: number, itemIndex: number) {
    setForm((current) => {
      const environments = [...current.environments];
      environments[environmentIndex] = { ...environments[environmentIndex], items: environments[environmentIndex].items.filter((_, index) => index !== itemIndex) };
      return { ...current, environments };
    });
  }

  async function saveQuickCustomer() {
    setQuickCustomerBusy(true);
    setError('');
    try {
      const customer = await request<Customer>('/customers', { method: 'POST', body: JSON.stringify({ ...quickCustomer, type: 'individual' }) });
      setCustomers((current) => [customer, ...current]);
      setForm((current) => ({ ...current, customerId: customer._id, customerName: customer.name }));
      setQuickCustomer({ name: '', document: '', phone: '', whatsapp: '', email: '' });
      setQuickCustomerOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Nao foi possivel cadastrar o cliente.');
    } finally {
      setQuickCustomerBusy(false);
    }
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const items = form.environments.flatMap((environment) => environment.items);
    if (!items.length || items.some((item) => !item.description.trim())) {
      setError('Adicione ao menos um item com descricao ao orcamento.');
      return;
    }
    setBusy(true);
    setError('');
    const environments = form.environments.map((environment) => ({ name: form.environmentsEnabled ? environment.name : 'Qualquer', items: environment.items.map(({ unitPriceInput, ...item }) => item) }));
    const payload = { ...form, projectDescription: form.environmentsEnabled ? form.projectDescription : 'Qualquer', environment: form.environmentsEnabled ? form.environments[0]?.name : 'Qualquer', items, environments, subtotalCents: subtotal, discountCents, finalCents, status: 'pending' };
    try {
      await request(editingQuoteId ? `/quotes/${editingQuoteId}` : '/quotes', { method: editingQuoteId ? 'PUT' : 'POST', body: JSON.stringify(payload) });
      setOpen(false);
      setEditingQuoteId(null);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Nao foi possivel salvar.');
    } finally {
      setBusy(false);
    }
  }

  async function approve(quote: Quote) {
    if (!confirm(`Aprovar o orcamento #${quote.number} e criar a venda?`)) return;
    try { await request(`/quotes/${quote._id}/approve`, { method: 'POST' }); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Nao foi possivel aprovar.'); }
  }

  async function removeQuote(quote: Quote) {
    if (!confirm(`Excluir o orçamento #${quote.number}?`)) return;
    setError('');
    try {
      await request(`/quotes/${quote._id}`, { method: 'DELETE' });
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível excluir o orçamento.');
    }
  }

  async function handleBulkDeleteQuotes() {
    const ids = Array.from(selectedQuoteIds);
    if (!ids.length || !confirm(`Excluir ${ids.length} orçamento${ids.length > 1 ? 's' : ''}?`)) return;
    setError('');
    try {
      await Promise.all(ids.map(id => request(`/quotes/${id}`, { method: 'DELETE' })));
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível excluir os orçamentos.');
    }
  }

  function openWhatsApp(quote: Quote) {
    const customer = customers.find((item) => item._id === quote.customerId);
    setWhatsappQuote(quote);
    setWhatsappNumber(customer?.whatsapp || customer?.phone || '');
    setWhatsappOpened(false);
    setWhatsappError('');
  }

  function sendWhatsApp() {
    if (!whatsappQuote) return;
    const number = whatsappNumber.replace(/\D/g, '');
    if (number.length < 10 || number.length > 15) { setWhatsappError('Informe um WhatsApp válido com DDD.'); return; }
    const popup = window.open(whatsappLink(number, quoteWhatsAppMessage(whatsappQuote)), '_blank');
    if (!popup) { setWhatsappError('O navegador bloqueou a abertura do WhatsApp. Permita pop-ups e tente novamente.'); return; }
    setWhatsappOpened(true);
    setWhatsappError('');
  }

  async function confirmWhatsAppSent() {
    if (!whatsappQuote || !whatsappOpened) return;
    setWhatsappBusy(true);
    setWhatsappError('');
    try {
      await request(`/quotes/${whatsappQuote._id}/sent`, { method: 'POST' });
      setWhatsappQuote(null);
      setWhatsappOpened(false);
      await load();
    } catch (cause) {
      setWhatsappError(cause instanceof Error ? cause.message : 'Não foi possível registrar o envio.');
    } finally {
      setWhatsappBusy(false);
    }
  }

    function printQuote(quote: Quote) { const environments = quote.environments?.length ? quote.environments : [{ name: quote.environment || 'Ambiente', items: quote.items }]; const roomVisual = (name: string) => { const key = name.toLowerCase(); const content = key.includes("cozinha") ? '<rect x="22" y="27" width="76" height="25" rx="2" fill="#c99d73"/><path d="M22 38h76M38 27v11M62 27v11M82 27v11" stroke="#f4eee8" stroke-width="2"/><circle cx="77" cy="46" r="5" fill="#8da4aa"/>' : key.includes("quarto") || key.includes("closet") ? '<rect x="25" y="38" width="70" height="14" rx="3" fill="#8da4aa"/><rect x="29" y="30" width="25" height="10" rx="2" fill="#d8b38d"/><rect x="72" y="25" width="14" height="27" fill="#c99d73"/>' : key.includes("sala") || key.includes("home") ? '<rect x="25" y="37" width="58" height="15" rx="5" fill="#8da4aa"/><rect x="32" y="29" width="44" height="10" rx="4" fill="#8da4aa"/><rect x="89" y="40" width="12" height="12" rx="2" fill="#c99d73"/>' : key.includes("banheiro") || key.includes("lavanderia") ? '<rect x="27" y="33" width="24" height="19" rx="8" fill="#8da4aa"/><rect x="62" y="25" width="25" height="27" rx="2" fill="#c99d73"/><circle cx="75" cy="35" r="5" fill="#f4eee8"/>' : key.includes("varanda") ? '<path d="M25 25v27M43 25v27M61 25v27M79 25v27M97 25v27" stroke="#c99d73" stroke-width="4"/><rect x="38" y="40" width="45" height="10" rx="3" fill="#8da4aa"/>' : '<rect x="28" y="31" width="25" height="21" rx="2" fill="#c99d73"/><rect x="67" y="37" width="28" height="15" rx="3" fill="#8da4aa"/><circle cx="60" cy="51" r="4" fill="#6f9278"/>'; return '<svg class="room-visual" viewBox="0 0 120 70" role="img" aria-label="Ilustração abstrata de ' + name + '"><rect width="120" height="70" rx="8" fill="#f4eee8"/><path d="M12 55h96M20 55V20h80v35M20 20l40-9 40 9" fill="none" stroke="#a8794b" stroke-width="3"/>' + content + '</svg>'; }; const lines = environments.flatMap(environment => environment.items.map(item => `<tr><td>${item.description}</td><td>${item.quantity} ${item.unit}</td><td>${money(item.unitPriceCents / 100)}</td><td>${money(item.totalCents / 100)}</td></tr>`)).join(""); const roomSections = environments.map(environment => `<section class="room"><div class="room-head">${roomVisual(environment.name)}<div><h2>${environment.name}</h2><p>Itens planejados para este ambiente</p></div></div><table><thead><tr><th>Descrição</th><th>Qtd.</th><th>Unitário</th><th>Total</th></tr></thead><tbody>${environment.items.map(item => `<tr><td>${item.description}</td><td>${item.quantity} ${item.unit}</td><td>${money(item.unitPriceCents / 100)}</td><td>${money(item.totalCents / 100)}</td></tr>`).join("")}</tbody></table></section>`).join(""); const companyLines = [companySettings.document, companySettings.phone, companySettings.email, companySettings.address].filter(Boolean).join(" • "); const logoData = companySettings.logoDataUrl || `${window.location.origin}/coli-marcenaria.jpg`; const logo = `<img class="logo" src="${logoData}" alt="Logo Coli Marcenaria" />`; const html = `<html><head><title>Orçamento #${quote.number}</title><style>body{font-family:Arial;color:#242424;padding:40px}.head{display:flex;align-items:center;gap:18px;border-bottom:2px solid #a8794b;padding-bottom:18px}.logo{max-width:110px;max-height:70px}h1{color:#a8794b;margin:0}table{width:100%;border-collapse:collapse;margin-top:25px}th,td{padding:12px;border-bottom:1px solid #ddd;text-align:left}th{background:#f4eee8}.total{text-align:right;margin-top:25px;font-size:20px} .customer{background:#f7f3ee;padding:14px;margin-top:22px}.room{margin-top:26px;break-inside:avoid}.room-head{display:flex;align-items:center;gap:14px;border-bottom:1px solid #ddd;padding-bottom:8px}.room-head h2{margin:0;color:#a8794b}.room-head p{margin:4px 0;color:#777}.room-visual{width:120px;height:70px} </style></head><body><div class="head">${logo}<div><h1>${companySettings.tradeName || "Coli Marcenaria"}</h1><p>${companyLines}</p></div></div><p>Orçamento #${quote.number} • ${new Date(quote.issueDate).toLocaleDateString("pt-BR")}</p><div class="customer"><strong>Cliente</strong><br/>${quote.customerName}<br/>${[quote.city, quote.state].filter(Boolean).join(", ")}<br/>${quote.projectDescription ?? ""}</div>${roomSections}<p class="total"><strong>Total: ${money(quote.finalCents / 100)}</strong></p><p>Prazo de entrega: ${quote.deliveryTime || "A combinar"}<br/>Validade: ${quote.validityDays} dias</p><p>${quote.paymentTerms || ""}</p></body></html>`; const popup = window.open("", "_blank"); if (popup) { popup.document.write(html); popup.document.close(); popup.print(); } }

  return <main className="content">
    <section className="page-toolbar"><div><p className="eyebrow">PROPOSTAS COMERCIAIS</p><h2>Orcamentos</h2><p className="page-subtitle">Crie propostas detalhadas para seus clientes.</p></div><button className="primary" type="button" onClick={reset}><Plus size={18} /> Novo orcamento</button></section>
    {error && <div className="error" role="alert">{error}</div>}
    <section className="quote-list">
      {selectedQuoteIds.size > 0 && <div className="bulk-actions"><button className="secondary" onClick={handleBulkDeleteQuotes} disabled={busy}>Excluir {selectedQuoteIds.size} selected</button></div>}
      {quotes.length ? quotes.map(quote => {
        const editable = ['draft', 'pending'].includes(quote.status);
        return <article className="quote-card" key={quote._id}>
          <div className="quote-number">#{quote.number}</div>
          <label className="quote-checkbox"><input type="checkbox" checked={selectedQuoteIds.has(quote._id)} onChange={() => setSelectedQuoteIds((current) => { const newSet = new Set(current); newSet.has(quote._id) ? newSet.delete(quote._id) : newSet.add(quote._id); return newSet; })} readOnly={quote.status !== 'draft' && quote.status !== 'pending'} /> Selecionar</label>
          <div className="quote-info"><strong>{quote.customerName}</strong><small>{quote.projectDescription || 'Sem descricao do projeto'}{quote.city || quote.state ? ` | ${[quote.city, quote.state].filter(Boolean).join(', ')}` : ''}{quote.deliveryTime ? ` | Entrega: ${quote.deliveryTime}` : ''}</small></div>
          <span className={`status-pill ${quote.status}`}>{quote.status === 'draft' ? 'Rascunho' : quote.status === 'pending' ? 'Pendente de aprovação' : quote.status === 'approved' ? 'Aprovado' : quote.status}</span>
          <strong className="quote-value">{money(quote.finalCents / 100)}</strong>
          {editable && <>
            <button type="button" className="approve-button" onClick={() => approve(quote)}>Aprovar</button>
            <button type="button" className="icon-button" aria-label={`Editar orçamento ${quote.number}`} onClick={() => editQuote(quote)}><Pencil size={17} /></button>
          </>}
          {quote.status !== 'approved' && <button type="button" className="icon-button danger" aria-label={`Excluir orçamento ${quote.number}`} onClick={() => removeQuote(quote)}><Trash2 size={17} /></button>}
          <button type="button" className="icon-button" aria-label={`Enviar orçamento ${quote.number} pelo WhatsApp`} onClick={() => openWhatsApp(quote)}><Send size={18} /></button>
          <button type="button" className="icon-button" aria-label={`Imprimir orçamento ${quote.number}`} onClick={() => printQuote(quote)}><FileText size={18} /></button>
        </article>;
      }) : <div className="empty-list"><FileText size={30} /><strong>Nenhum orçamento criado</strong><p>Monte sua primeira proposta comercial.</p><button className="primary" type="button" onClick={reset}>Criar orçamento</button></div>}
    </section>
    {whatsappQuote && <div className="modal-backdrop"><div className="modal-card whatsapp-card" role="dialog" aria-modal="true" aria-labelledby="whatsapp-title"><div className="modal-header"><h3 id="whatsapp-title">Enviar orçamento pelo WhatsApp</h3><button type="button" className="icon-button" aria-label="Fechar" onClick={() => setWhatsappQuote(null)}><X /></button></div><label>WhatsApp<input value={whatsappNumber} onChange={(event) => setWhatsappNumber(event.target.value)} placeholder="(11) 99999-9999" /></label><p className="whatsapp-help">A mensagem inclui os itens, valores, validade e condições do orçamento. Depois de enviar no WhatsApp, volte aqui para registrar a data.</p>{whatsappError && <div className="error" role="alert">{whatsappError}</div>}<div className="modal-actions"><button type="button" className="secondary" onClick={() => setWhatsappQuote(null)}>Fechar</button><button type="button" className="primary" onClick={sendWhatsApp}><Send size={16} /> {whatsappOpened ? 'Abrir WhatsApp novamente' : 'Abrir WhatsApp'}</button>{whatsappOpened && <button type="button" className="approve-button" onClick={confirmWhatsAppSent} disabled={whatsappBusy}>{whatsappBusy ? 'Registrando...' : 'Já enviei o orçamento'}</button>}</div></div></div>}
    {open && <div className="modal-backdrop"><form className="modal-card quote-modal" onSubmit={save}><div className="modal-header"><div><p className="eyebrow">{editingQuoteId ? 'EDITAR PROPOSTA' : 'NOVA PROPOSTA'}</p><h3>{editingQuoteId ? 'Editar orcamento' : 'Montar orcamento'}</h3></div><button type="button" className="icon-button" aria-label="Fechar" onClick={() => { setOpen(false); setEditingQuoteId(null); }}><X /></button></div>
      <div className="form-grid"><label className="wide">Cliente<select value={form.customerId} onChange={(event) => { const customer = customers.find((item) => item._id === event.target.value); setForm((current) => ({ ...current, customerId: event.target.value, customerName: customer?.name ?? '' })); }} required><option value="">Selecione um cliente</option>{customers.map((customer) => <option key={customer._id} value={customer._id}>{customer.name}</option>)}</select></label>
        <div className="wide"><button type="button" className="quick-add-button" onClick={() => setQuickCustomerOpen((value) => !value)}><Plus size={14} /> Cadastrar novo cliente</button>{quickCustomerOpen && <div className="quick-customer-form"><div className="quick-form-title"><strong>Novo cliente</strong><button type="button" className="icon-button" aria-label="Fechar cadastro de cliente" onClick={() => setQuickCustomerOpen(false)}><X size={15} /></button></div><div className="form-grid"><label className="wide">Nome<input value={quickCustomer.name} onChange={(event) => setQuickCustomer({ ...quickCustomer, name: event.target.value })} required /></label><label>CPF/CNPJ<input value={quickCustomer.document} onChange={(event) => setQuickCustomer({ ...quickCustomer, document: event.target.value })} /></label><label>Telefone<input value={quickCustomer.phone} onChange={(event) => setQuickCustomer({ ...quickCustomer, phone: event.target.value })} /></label><label>WhatsApp<input value={quickCustomer.whatsapp} onChange={(event) => setQuickCustomer({ ...quickCustomer, whatsapp: event.target.value })} /></label><label>E-mail<input type="email" value={quickCustomer.email} onChange={(event) => setQuickCustomer({ ...quickCustomer, email: event.target.value })} /></label></div><button type="button" className="primary" onClick={saveQuickCustomer} disabled={quickCustomerBusy}>{quickCustomerBusy ? 'Salvando...' : 'Salvar e selecionar cliente'}</button></div>}</div>
        <label className="wide">Descricao geral do projeto<input value={form.projectDescription} disabled={!form.environmentsEnabled} onChange={(event) => setForm({ ...form, projectDescription: event.target.value })} placeholder={form.environmentsEnabled ? 'Descreva o projeto' : 'Qualquer'} /></label>
        <label>Cidade<input value={form.city} onChange={(event) => setForm({ ...form, city: event.target.value })} /></label><label>Estado<input maxLength={2} value={form.state} onChange={(event) => setForm({ ...form, state: event.target.value.toUpperCase() })} /></label>
        <label>Validade (dias)<input type="number" min={1} value={form.validityDays} onChange={(event) => setForm({ ...form, validityDays: Number(event.target.value) })} required /></label><label>Prazo de entrega<input value={form.deliveryTime} onChange={(event) => setForm({ ...form, deliveryTime: event.target.value })} placeholder="Ex.: 30 dias uteis" /></label>
        <label className="wide">Condicoes de pagamento<textarea value={form.paymentTerms} onChange={(event) => setForm({ ...form, paymentTerms: event.target.value })} placeholder="Ex.: 50% na aprovacao e saldo na instalacao" /></label>
        <label className="wide environment-toggle"><input type="checkbox" checked={form.environmentsEnabled} onChange={(event) => setForm((current) => event.target.checked ? { ...current, environmentsEnabled: true, projectDescription: '' } : { ...current, environmentsEnabled: false, projectDescription: 'Qualquer', environments: [{ name: 'Qualquer', items: current.environments.flatMap((environment) => environment.items) }] })} /> Separar itens por ambiente</label>
      </div>
      <div className="items-header"><h4>{form.environmentsEnabled ? 'Ambientes e itens' : 'Itens do orcamento'}</h4>{form.environmentsEnabled && <button type="button" className="secondary" onClick={() => setForm((current) => ({ ...current, environments: [...current.environments, newQuoteEnvironment('Novo ambiente')] }))}><Plus size={15} /> Adicionar ambiente</button>}</div>
      {form.environments.map((environment, environmentIndex) => <section className="environment-editor" key={environmentIndex}><div className="environment-heading"><div><span className="eyebrow">{form.environmentsEnabled ? `AMBIENTE ${environmentIndex + 1}` : 'AMBIENTE'}</span>{form.environmentsEnabled ? <select className="environment-name" value={environment.name} onChange={(event) => setForm((current) => { const environments = [...current.environments]; environments[environmentIndex] = { ...environment, name: event.target.value }; return { ...current, environments }; })}><option value="Cozinha">Cozinha</option><option value="Quarto">Quarto</option><option value="Sala">Sala</option><option value="Banheiro">Banheiro</option><option value="Escritorio">Escritorio</option><option value="Lavanderia">Lavanderia</option><option value="Varanda">Varanda</option><option value="Closet">Closet</option><option value="Home office">Home office</option><option value="Outro">Outro</option><option value="Novo ambiente">Novo ambiente</option></select> : <strong className="environment-name">Qualquer</strong>}</div>{form.environmentsEnabled && form.environments.length > 1 && <button type="button" className="icon-button danger" aria-label="Remover ambiente" onClick={() => setForm((current) => ({ ...current, environments: current.environments.filter((_, index) => index !== environmentIndex) }))}><Trash2 size={16} /></button>}</div>
        <div className="quote-items">{environment.items.map((item, itemIndex) => <div className="quote-item-row" key={itemIndex}><input className="item-description" placeholder="Descricao detalhada" value={item.description} onChange={(event) => updateItem(environmentIndex, itemIndex, 'description', event.target.value)} required /><input className="item-quantity" aria-label="Quantidade" type="number" min={0.01} step="0.01" value={item.quantity} onChange={(event) => updateItem(environmentIndex, itemIndex, 'quantity', event.target.value)} /><input className="item-unit" aria-label="Unidade" value={item.unit} onChange={(event) => updateItem(environmentIndex, itemIndex, 'unit', event.target.value)} /><input className="item-price" aria-label="Preco unitario" type="text" inputMode="decimal" placeholder="0,00" value={item.unitPriceInput ?? (item.unitPriceCents / 100).toFixed(2)} onChange={(event) => updateItem(environmentIndex, itemIndex, 'unitPriceCents', event.target.value)} /><strong>{money(item.totalCents / 100)}</strong><button type="button" className="icon-button danger item-remove-button" aria-label="Excluir item" onClick={() => removeItem(environmentIndex, itemIndex)}><Trash2 size={15} /></button></div>)}</div>
        <button type="button" className="link-button add-item-button" onClick={() => setForm((current) => { const environments = [...current.environments]; environments[environmentIndex] = { ...environment, items: [...environment.items, newQuoteItem()] }; return { ...current, environments }; })}><Plus size={14} /> Adicionar item</button>
      </section>)}
      <div className="quote-total"><label>Desconto (%)<input type="number" min={0} max={100} step="0.01" value={form.discountPercent} onChange={(event) => setForm({ ...form, discountPercent: Number(event.target.value) })} /></label><div><span>Subtotal: {money(subtotal / 100)}</span><span>Desconto: {money(discountCents / 100)}</span><strong>Total: {money(finalCents / 100)}</strong></div></div>
      <label className="quote-notes-label">Observacoes<textarea value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></label>
      <div className="modal-actions"><button type="button" className="secondary" onClick={() => { setOpen(false); setEditingQuoteId(null); }}>Cancelar</button><button className="primary" disabled={busy}>{busy ? 'Salvando...' : editingQuoteId ? 'Salvar alteracoes' : 'Salvar orcamento'}</button></div>
    </form></div>}
  </main>;
}
function FinancePage() {
  const [transactions, setTransactions] = useState<Transaction[]>([]), [accounts, setAccounts] = useState<AccountPlan[]>([]), [centers, setCenters] = useState<CostCenter[]>([]), [customers, setCustomers] = useState<Customer[]>([]), [open, setOpen] = useState(false), [editingTransactionId, setEditingTransactionId] = useState<string | null>(null), [catalogEditor, setCatalogEditor] = useState<CatalogEditor | null>(null), [selectedTransaction, setSelectedTransaction] = useState<Transaction | null>(null), [selectedTransactionIds, setSelectedTransactionIds] = useState<Set<string>>(new Set()), [settlementPayment, setSettlementPayment] = useState('pix'), [error, setError] = useState(''), [busy, setBusy] = useState(false), [boletoReading, setBoletoReading] = useState(false), [filterType, setFilterType] = useState('all'), [filterStatus, setFilterStatus] = useState('all');
  const [lastBoletoDiagnostic, setLastBoletoDiagnostic] = useState<string | null>(null);
  const [form, setForm] = useState({ type: 'payable' as Transaction['type'], description: '', amount: '', dueDate: new Date().toISOString().slice(0, 10), notes: '', accountId: '', costCenterId: '', contactName: '', customerId: '', paymentMethod: 'boleto', recurrence: 'none' as NonNullable<Transaction['recurrence']>, recurrenceCount: 12 });
  async function load() { const query = `?${filterType !== 'all' ? `type=${filterType}&` : ''}${filterStatus !== 'all' ? `status=${filterStatus}` : ''}`; const [transactionData, accountData, centerData, customerData] = await Promise.all([request<Transaction[]>(`/transactions${query}`), request<AccountPlan[]>('/account-plans'), request<CostCenter[]>('/cost-centers'), request<Customer[]>('/customers')]); setTransactions(transactionData); setAccounts(accountData); setCenters(centerData); setCustomers(customerData); }
  useEffect(() => { load().catch(e => setError(e instanceof Error ? e.message : 'Erro ao carregar financeiro.')); }, [filterType, filterStatus]);
  async function save(e: React.FormEvent) { e.preventDefault(); setBusy(true); setError(''); try { await request(editingTransactionId ? `/transactions/${editingTransactionId}` : '/transactions', { method: editingTransactionId ? 'PUT' : 'POST', body: JSON.stringify({ ...form, amountCents: Math.round(Number(form.amount) * 100) }) }); setOpen(false); setEditingTransactionId(null); setForm({ type: 'payable', description: '', amount: '', dueDate: new Date().toISOString().slice(0, 10), notes: '', accountId: '', costCenterId: '', contactName: '', customerId: '', paymentMethod: 'boleto', recurrence: 'none', recurrenceCount: 12 }); await load(); } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível salvar.'); } finally { setBusy(false); } }
  function createNormalizedImageFile(file: File): Promise<{ file: File; originalSize: number; compressedSize: number; mimeType: string }> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = async (e) => {
        if (!e.target?.result) return reject(new Error('Não foi possível ler o arquivo.'));
        const img = new Image();
        img.onload = async () => {
          try {
            let width = img.width;
            let height = img.height;
            const maxDimension = 2000;
            if (width > height) {
              if (width > maxDimension) {
                height = (height / width) * maxDimension;
                width = maxDimension;
              }
            } else {
              if (height > maxDimension) {
                width = (width / height) * maxDimension;
                height = maxDimension;
              }
            }
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            if (!ctx) return reject(new Error('Não foi possível obter contexto do canvas.'));
            ctx.clearRect(0, 0, width, height);
            ctx.drawImage(img, 0, 0, width, height);
            const quality = 0.85;
            const mimeType = 'image/jpeg';
            canvas.toBlob((blob) => {
              if (!blob) return reject(new Error('Falha ao gerar blob da imagem.'));
              const originalSize = file.size;
              const compressedSize = blob.size;
              const normalizedName = file.name.replace(/\.[^ .]+$/, '') + '.jpg';
              const normalizedFile: File = new File([blob], normalizedName, { type: mimeType });
              resolve({ file: normalizedFile, originalSize, compressedSize, mimeType });
            }, mimeType, quality);
          } catch (err) { reject(err); }
        };
        img.onerror = (err) => reject(new Error(`Erro ao carregar imagem: ${err}`));
        img.src = e.target.result as string;
      };
      reader.onerror = (err) => reject(new Error(`Erro ao ler arquivo: ${err}`));
      reader.readAsDataURL(file);
    });
  }

  async function readBoleto(file: File) { if (boletoReading) return; setBoletoReading(true); setError(''); setLastBoletoDiagnostic(null); try { let processedFile = file; let originalName = file.name; let originalMime = file.type; let originalSize = file.size; let mimeTypeDetected = originalMime; if (!file.type || !file.type.startsWith('image/')) { const ext = file.name.replace(/.*\.([^.]+)$/, '$1').toLowerCase(); if (['heic','heif','jpeg','jpg','png','webp'].includes(ext)) { mimeTypeDetected = `image/${ext === 'jpeg' ? 'jpeg' : ext === 'heic' || ext === 'heif' ? 'jpeg' : ext}`; } else { mimeTypeDetected = 'application/pdf'; } } if (file.type && file.type.startsWith('image/') && file.size > 1024 * 1024) { const normalized = await createNormalizedImageFile(file); processedFile = normalized.file; originalSize = normalized.originalSize; originalName = normalized.file.name; mimeTypeDetected = normalized.mimeType; } const body = new FormData(); body.append('file', processedFile, processedFile.name); const data = await request<{ description?: string; amount?: number | null; dueDate?: string | null }>('/transactions/read-boleto', { method: 'POST', body }); setForm(current => ({ ...current, description: data.description || current.description, amount: data.amount != null ? String(data.amount) : current.amount, dueDate: data.dueDate || current.dueDate })); setLastBoletoDiagnostic(`SUCESSO: original=${originalName}(${formatBytes(originalSize)}), processado=${processedFile.name}(${formatBytes(processedFile.size)}), MIME=${mimeTypeDetected}`); } catch (e) { const err = e instanceof Error ? e : new Error('Erro desconhecido'); const msg = err.message || 'Erro inesperado'; setLastBoletoDiagnostic(`FALHA: ${msg}`); setError(`Não foi possível interpretar o boleto: ${msg}`); } finally { setBoletoReading(false); } }
  function handleBoletoFile(e: React.ChangeEvent<HTMLInputElement>) { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (file) void readBoleto(file); }
  async function pay(e: React.FormEvent) { e.preventDefault(); if (!selectedTransaction) return; setBusy(true); setError(''); try { await request(`/transactions/${selectedTransaction._id}/pay`, { method: 'POST', body: JSON.stringify({ paymentMethod: settlementPayment }) }); setSelectedTransaction(null); await load(); } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível baixar o lançamento.'); } finally { setBusy(false); } }
  function editTransaction(transaction: Transaction) { setEditingTransactionId(transaction._id); setForm({ type: transaction.type, description: transaction.description, amount: (transaction.amountCents / 100).toFixed(2), dueDate: new Date(transaction.dueDate).toISOString().slice(0, 10), notes: transaction.notes ?? '', accountId: transaction.accountId ?? '', costCenterId: transaction.costCenterId ?? '', contactName: transaction.contactName ?? '', customerId: transaction.customerId ?? '', paymentMethod: transaction.paymentMethod ?? 'other', recurrence: transaction.recurrence ?? 'none', recurrenceCount: transaction.recurrenceCount ?? 12 }); setError(''); setOpen(true); }
  async function removeTransaction(transaction: Transaction) { if (!confirm(`Excluir o lançamento "${transaction.description}"?`)) return; setError(''); try { await request(`/transactions/${transaction._id}`, { method: 'DELETE' }); await load(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível excluir o lançamento.'); } }
  async function saveCatalog(event: React.FormEvent) { event.preventDefault(); if (!catalogEditor) return; setBusy(true); setError(''); const path = catalogEditor.kind === 'account' ? '/account-plans' : '/cost-centers'; const payload = catalogEditor.kind === 'account' ? { name: catalogEditor.name, code: catalogEditor.code, nature: catalogEditor.nature } : { name: catalogEditor.name, code: catalogEditor.code }; try { await request(catalogEditor._id ? `${path}/${catalogEditor._id}` : path, { method: catalogEditor._id ? 'PUT' : 'POST', body: JSON.stringify(payload) }); setCatalogEditor(null); await load(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível salvar o cadastro.'); } finally { setBusy(false); } }
  async function removeCatalog(kind: CatalogEditor['kind'], item: AccountPlan | CostCenter) { const label = kind === 'account' ? 'plano de contas' : 'centro de custo'; if (!confirm(`Excluir o ${label} "${item.name}"?`)) return; setError(''); try { await request(`${kind === 'account' ? '/account-plans' : '/cost-centers'}/${item._id}`, { method: 'DELETE' }); await load(); } catch (cause) { setError(cause instanceof Error ? cause.message : `Não foi possível excluir o ${label}.`); } }
  async function handleBulkDeleteTransactions() {
    const ids = Array.from(selectedTransactionIds);
    if (!ids.length || !confirm(`Excluir ${ids.length} lançamento${ids.length > 1 ? 's' : ''}?`)) return;
    setError('');
    try {
      await Promise.all(ids.map(id => request(`/transactions/${id}`, { method: 'DELETE' })));
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível excluir os lançamentos.');
    }
  }
  const openReceivables = transactions.filter(item => item.type === 'receivable' && item.status === 'open').reduce((sum, item) => sum + item.amountCents, 0); const openPayables = transactions.filter(item => item.type === 'payable' && item.status === 'open').reduce((sum, item) => sum + item.amountCents, 0);
  return <main className="content">
    <section className="page-toolbar">
      <div><p className="eyebrow">CONTROLE FINANCEIRO</p><h2>Financeiro</h2><p className="page-subtitle">Acompanhe contas a receber e a pagar.</p></div>
      <button className="primary" onClick={() => { setEditingTransactionId(null); setError(''); setOpen(true); }}><Plus size={18} /> Novo lançamento</button>
    </section>
    {error && <div className="error" role="alert">{error}</div>}
    <div className="metric-grid finance-metrics">
      <article className="metric-card"><p>A receber em aberto</p><strong>{money(openReceivables / 100)}</strong></article>
      <article className="metric-card"><p>A pagar em aberto</p><strong>{money(openPayables / 100)}</strong></article>
    </div>
    <section className="settings-section finance-catalogs">
      <div className="section-title"><WalletCards size={19} /><div><h3>Cadastros financeiros</h3><p>Gerencie planos de contas e centros de custo usados nos lançamentos.</p></div></div>
      <div className="finance-catalog-grid">
        <div className="finance-catalog">
          <div className="finance-catalog-heading"><h4>Plano de contas</h4><button type="button" className="quick-add-button" onClick={() => { setError(''); setCatalogEditor({ kind: 'account', name: '', code: '', nature: 'expense' }); }}><Plus size={14} /> Novo plano</button></div>
          {accounts.length ? accounts.map(account => <div className="finance-catalog-row" key={account._id}><div><strong>{account.code} · {account.name}</strong><small>{account.nature === 'income' ? 'Receita' : 'Despesa'}</small></div><button type="button" className="icon-button" aria-label={`Editar ${account.name}`} onClick={() => { setError(''); setCatalogEditor({ kind: 'account', ...account }); }}><Pencil size={16} /></button><button type="button" className="icon-button danger" aria-label={`Excluir ${account.name}`} onClick={() => removeCatalog('account', account)}><Trash2 size={16} /></button></div>) : <p className="catalog-empty">Nenhum plano de contas cadastrado.</p>}
        </div>
        <div className="finance-catalog">
          <div className="finance-catalog-heading"><h4>Centros de custo</h4><button type="button" className="quick-add-button" onClick={() => { setError(''); setCatalogEditor({ kind: 'center', name: '', code: '', nature: 'expense' }); }}><Plus size={14} /> Novo centro</button></div>
          {centers.length ? centers.map(center => <div className="finance-catalog-row" key={center._id}><div><strong>{center.code} · {center.name}</strong></div><button type="button" className="icon-button" aria-label={`Editar ${center.name}`} onClick={() => { setError(''); setCatalogEditor({ kind: 'center', ...center, nature: 'expense' }); }}><Pencil size={16} /></button><button type="button" className="icon-button danger" aria-label={`Excluir ${center.name}`} onClick={() => removeCatalog('center', center)}><Trash2 size={16} /></button></div>) : <p className="catalog-empty">Nenhum centro de custo cadastrado.</p>}
        </div>
      </div>
    </section>
    {selectedTransactionIds.size > 0 && <div className="bulk-actions"><button className="secondary" onClick={handleBulkDeleteTransactions} disabled={busy}>Excluir {selectedTransactionIds.size} selected</button></div>}
    <div className="finance-filters">
      <select value={filterType} onChange={e => setFilterType(e.target.value)}><option value="all">Todos os tipos</option><option value="receivable">A receber</option><option value="payable">A pagar</option></select>
      <select value={filterStatus} onChange={e => setFilterStatus(e.target.value)}><option value="all">Todos os status</option><option value="open">Em aberto</option><option value="paid">Pagos</option></select>
    </div>
    <section className="quote-list finance-list">
      {transactions.length ? transactions.map(transaction => <article className="quote-card" key={transaction._id}>
        <label className="quote-checkbox"><input type="checkbox" checked={selectedTransactionIds.has(transaction._id)} onChange={() => setSelectedTransactionIds((current) => { const newSet = new Set(current); newSet.has(transaction._id) ? newSet.delete(transaction._id) : newSet.add(transaction._id); return newSet; })} readOnly={transaction.status !== 'open'} /> Selecionar</label>
        <div className="quote-info"><strong>{transaction.description}</strong><small>{transaction.type === 'receivable' ? 'A receber' : 'A pagar'} · Vencimento {new Date(transaction.dueDate).toLocaleDateString('pt-BR', { timeZone: 'UTC' })} · {accounts.find(item => item._id === transaction.accountId)?.name ?? 'Sem conta'} · {centers.find(item => item._id === transaction.costCenterId)?.name ?? 'Sem centro'}{transaction.recurrence === 'monthly' ? ` · Conta fixa mensal${transaction.recurrenceCount ? ` (${transaction.recurrenceIndex ?? 1}/${transaction.recurrenceCount})` : ''}` : transaction.recurrence === 'yearly' ? ` · Conta fixa anual${transaction.recurrenceCount ? ` (${transaction.recurrenceIndex ?? 1}/${transaction.recurrenceCount})` : ''}` : ''}</small></div>
        <span className={`status-pill ${transaction.status}`}>{transaction.status === 'open' ? 'Em aberto' : transaction.status === 'paid' ? 'Pago' : 'Cancelado'}</span>
        <strong className="quote-value">{money(transaction.amountCents / 100)}</strong>
        {transaction.status === 'open' && <>
          <button type="button" className="approve-button" onClick={() => { setSelectedTransaction(transaction); setSettlementPayment(transaction.paymentMethod || 'pix'); }}>Dar baixa</button>
          <button type="button" className="icon-button" aria-label={`Editar ${transaction.description}`} onClick={() => editTransaction(transaction)}><Pencil size={16} /></button>
          <button type="button" className="icon-button danger" aria-label={`Excluir ${transaction.description}`} onClick={() => removeTransaction(transaction)}><Trash2 size={16} /></button>
        </>}
      </article>) : <div className="empty-list"><WalletCards size={30} /><strong>Nenhum lançamento financeiro</strong><p>Registre sua primeira conta.</p></div>}
    </section>
    {open && <div className="modal-backdrop"><form className="modal-card" onSubmit={save}>
      <div className="modal-header"><div><p className="eyebrow">{editingTransactionId ? 'EDITAR LANÇAMENTO' : 'NOVO LANÇAMENTO'}</p><h3>{editingTransactionId ? 'Editar conta' : 'Registrar conta'}</h3></div><button type="button" className="icon-button" aria-label="Fechar" onClick={() => { setOpen(false); setEditingTransactionId(null); }}><X /></button></div>
      {!editingTransactionId && <div className="boleto-reader" aria-busy={boletoReading}><div><strong>Ler boleto com IA</strong><small>Escolha uma foto ou PDF para preencher os dados automaticamente.</small>{boletoReading && <small role="status">Interpretando boleto...</small>}<small className="diagnostic" title={lastBoletoDiagnostic || ''}>{lastBoletoDiagnostic || ''}</small></div><label className="upload-button">Tirar foto<input type="file" accept="image/*" capture="environment" disabled={boletoReading} onChange={handleBoletoFile} /></label><label className="upload-button">Escolher imagem ou PDF<input type="file" accept="image/*,application/pdf,.pdf" disabled={boletoReading} onChange={handleBoletoFile} /></label></div>}
      <div className="form-grid">
        <label>Tipo<select value={form.type} onChange={e => setForm({ ...form, type: e.target.value as Transaction['type'] })}><option value="payable">A pagar</option><option value="receivable">A receber</option></select></label>
        <label>Valor<input type="number" min="0.01" step="0.01" value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} required /></label>
        <label className="wide">Descrição<input value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} required /></label>
        <label>Vencimento<input type="date" value={form.dueDate} onChange={e => setForm({ ...form, dueDate: e.target.value })} required /></label>
        <label>Plano de contas<select value={form.accountId} onChange={e => setForm({ ...form, accountId: e.target.value })} required><option value="">Selecione uma conta</option>{accounts.filter(item => item.nature === (form.type === 'receivable' ? 'income' : 'expense')).map(account => <option key={account._id} value={account._id}>{account.code} - {account.name}</option>)}</select></label>
        <label>Centro de custo<select value={form.costCenterId} onChange={e => setForm({ ...form, costCenterId: e.target.value })}><option value="">Sem centro</option>{centers.map(center => <option key={center._id} value={center._id}>{center.code} - {center.name}</option>)}</select></label>
        <label>Contato/Fornecedor<input value={form.contactName} onChange={e => setForm({ ...form, contactName: e.target.value })} /></label>
        <label>Cliente relacionado<select value={form.customerId} onChange={e => setForm({ ...form, customerId: e.target.value })}><option value="">Sem cliente vinculado</option>{customers.map(customer => <option key={customer._id} value={customer._id}>{customer.name}</option>)}</select></label>
        <label>Forma de pagamento<select value={form.paymentMethod} onChange={e => setForm({ ...form, paymentMethod: e.target.value as NonNullable<Transaction['paymentMethod']> })}><option value="boleto">Boleto</option><option value="pix">PIX</option><option value="transfer">Transferência</option><option value="cash">Dinheiro</option><option value="card">Cartão</option><option value="other">Outro</option></select></label>
        {!editingTransactionId && <label>Recorrência<select value={form.recurrence} onChange={e => setForm({ ...form, recurrence: e.target.value as NonNullable<Transaction['recurrence']>, recurrenceCount: e.target.value === 'yearly' ? 5 : 12 })}><option value="none">Não recorrente</option><option value="monthly">Conta fixa mensal</option><option value="yearly">Conta fixa anual</option></select></label>}
        {!editingTransactionId && form.recurrence !== 'none' && <label>{form.recurrence === 'monthly' ? 'Preencher meses' : 'Preencher anos'}<input type="number" min="1" max="120" value={form.recurrenceCount} onChange={e => setForm({ ...form, recurrenceCount: Math.max(1, Math.min(120, Number(e.target.value) || 1)) })} required /><small>Serão criados {form.recurrenceCount} lançamentos iguais.</small></label>}
        {editingTransactionId && <p className="wide settings-help">A edição altera somente este lançamento. Outras parcelas recorrentes permanecem iguais.</p>}
        <label className="wide">Observações<textarea value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} /></label>
      </div>
      {error && <div className="error" role="alert">{error}</div>}
      <div className="modal-actions"><button type="button" className="secondary" onClick={() => { setOpen(false); setEditingTransactionId(null); }}>Cancelar</button><button className="primary" disabled={busy}>{busy ? 'Salvando...' : editingTransactionId ? 'Salvar alterações' : 'Salvar lançamento'}</button></div>
    </form></div>}
    {catalogEditor && <div className="modal-backdrop"><form className="modal-card" onSubmit={saveCatalog}>
      <div className="modal-header"><div><p className="eyebrow">CADASTROS FINANCEIROS</p><h3>{catalogEditor._id ? 'Editar' : 'Novo'} {catalogEditor.kind === 'account' ? 'plano de contas' : 'centro de custo'}</h3></div><button type="button" className="icon-button" aria-label="Fechar" onClick={() => setCatalogEditor(null)}><X /></button></div>
      <div className="form-grid"><label>Nome<input value={catalogEditor.name} onChange={event => setCatalogEditor({ ...catalogEditor, name: event.target.value })} required /></label><label>Código<input value={catalogEditor.code} onChange={event => setCatalogEditor({ ...catalogEditor, code: event.target.value })} required /></label>{catalogEditor.kind === 'account' && <label>Natureza<select value={catalogEditor.nature} onChange={event => setCatalogEditor({ ...catalogEditor, nature: event.target.value as CatalogEditor['nature'] })}><option value="income">Receita</option><option value="expense">Despesa</option></select></label>}</div>
      {error && <div className="error" role="alert">{error}</div>}
      <div className="modal-actions"><button type="button" className="secondary" onClick={() => setCatalogEditor(null)}>Cancelar</button><button className="primary" disabled={busy}>{busy ? 'Salvando...' : 'Salvar cadastro'}</button></div>
    </form></div>}
    {selectedTransaction && <div className="modal-backdrop"><form className="modal-card" onSubmit={pay}>
      <div className="modal-header"><div><p className="eyebrow">BAIXA FINANCEIRA</p><h3>{selectedTransaction.type === 'receivable' ? 'Confirmar recebimento' : 'Confirmar pagamento'}</h3></div><button type="button" className="icon-button" aria-label="Fechar" onClick={() => setSelectedTransaction(null)}><X /></button></div>
      <div className="billing-summary"><strong>{selectedTransaction.description}</strong><span>Valor: {money(selectedTransaction.amountCents / 100)}</span><span>Vencimento: {new Date(selectedTransaction.dueDate).toLocaleDateString('pt-BR', { timeZone: 'UTC' })}</span></div>
      <label>Forma de pagamento<select value={settlementPayment} onChange={e => setSettlementPayment(e.target.value)}><option value="pix">PIX</option><option value="boleto">Boleto</option><option value="transfer">Transferência</option><option value="cash">Dinheiro</option><option value="card">Cartão</option><option value="other">Outro</option></select></label>
      {error && <div className="error" role="alert">{error}</div>}
      <div className="modal-actions"><button type="button" className="secondary" onClick={() => setSelectedTransaction(null)}>Cancelar</button><button className="primary" disabled={busy}>{busy ? 'Confirmando...' : selectedTransaction.type === 'receivable' ? 'Confirmar recebimento' : 'Confirmar pagamento'}</button></div>
    </form></div>}
  </main>;
}

function saleStatusLabel(sale: Sale) {
  if (sale.status === 'pending_billing') return 'Pendente de faturamento';
  if (sale.status === 'cancelled') return 'Cancelada';
  if (sale.settled) return 'Faturada · quitada';
  if ((sale.openBalanceCents ?? 0) > 0) return `Faturada · saldo em aberto ${money((sale.openBalanceCents ?? 0) / 100)}`;
  return 'Faturada';
}

function SalesPage() {
  const [sales, setSales] = useState<Sale[]>([]);
  const [error, setError] = useState('');
  const [selectedSale, setSelectedSale] = useState<Sale | null>(null), [selectedSaleIds, setSelectedSaleIds] = useState<Set<string>>(new Set());
  const [billing, setBilling] = useState({
    paymentMethod: 'pix',
    dueDate: '',
    installmentCount: '1',
  });
  const [busy, setBusy] = useState(false);

  async function load() {
    setSales(await request<Sale[]>('/sales'));
  }

  useEffect(() => {
    load().catch(error => setError(error instanceof Error ? error.message : 'Erro ao carregar vendas.'));
  }, []);

  function openBilling(sale: Sale) {
    setSelectedSale(sale);
    setBilling({
      paymentMethod: 'pix',
      dueDate: '',
      installmentCount: '1',
    });
  }

  async function bill(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedSale) return;

    const installmentCount = Number(billing.installmentCount);
    if (!Number.isInteger(installmentCount) || installmentCount < 1 || installmentCount > 120) {
      setError('A quantidade de parcelas deve estar entre 1 e 120.');
      return;
    }

    setBusy(true);
    setError('');
    try {
      await request(`/sales/${selectedSale._id}/bill`, {
        method: 'POST',
        body: JSON.stringify({
          paymentMethod: billing.paymentMethod,
          dueDate: billing.dueDate,
          installmentCount,
        }),
      });
      setSelectedSale(null);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível faturar.');
    } finally {
      setBusy(false);
    }
  }

  async function handleBulkDeleteSales() {
    const ids = Array.from(selectedSaleIds);
    if (!ids.length || !confirm(`Excluir ${ids.length} venda${ids.length > 1 ? 's' : ''}?`)) return;
    setError('');
    try {
      await Promise.all(ids.map(id => request(`/sales/${id}`, { method: 'DELETE' })));
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível excluir as vendas.');
    }
  }

  const downPaymentPreview = selectedSale ? Math.round(selectedSale.totalCents / 2) : 0;
  const balancePreview = selectedSale ? selectedSale.totalCents - downPaymentPreview : 0;

  return <main className="content">
    <section className="page-toolbar"><div><p className="eyebrow">COMERCIAL</p><h2>Vendas e faturamento</h2><p className="page-subtitle">Fature a venda com entrada obrigatória de 50% e programe os recebimentos.</p></div></section>
    {error && <div className="error">{error}</div>}
    {selectedSaleIds.size > 0 && <div className="bulk-actions"><button className="secondary" onClick={handleBulkDeleteSales} disabled={busy}>Excluir {selectedSaleIds.size} selected</button></div>}
    <section className="quote-list">{sales.length ? sales.map(sale => <article className="quote-card" key={sale._id}>
      <label className="quote-checkbox"><input type="checkbox" checked={selectedSaleIds.has(sale._id)} onChange={() => setSelectedSaleIds((current) => { const newSet = new Set(current); newSet.has(sale._id) ? newSet.delete(sale._id) : newSet.add(sale._id); return newSet; })} readOnly={sale.status !== 'pending_billing'} /> Selecionar</label>
      <div className="quote-number">#{sale.quoteNumber}</div>
      <div className="quote-info"><strong>{sale.customerName}</strong><small>Aprovada em {new Date(sale.approvedAt).toLocaleDateString('pt-BR')}{sale.status === 'billed' && ` · Entrada ${money((sale.downPaymentCents ?? 0) / 100)} · Saldo ${money((sale.balanceDueCents ?? 0) / 100)}${sale.balanceDueCents ? ` · ${sale.installmentCount ?? 1} parcela(s)` : ''}`}</small></div>
      <span className={`status-pill ${sale.status}${sale.settled ? ' settled' : (sale.openBalanceCents ?? 0) > 0 ? ' open-balance' : ''}`}>{saleStatusLabel(sale)}</span>
      <strong className="quote-value">{money(sale.totalCents / 100)}</strong>
      {sale.status === 'pending_billing' && <button className="approve-button" onClick={() => openBilling(sale)}>Faturar e receber</button>}
    </article>) : <div className="empty-list"><BriefcaseBusiness size={30} /><strong>Nenhuma venda aprovada</strong><p>Aprove um orçamento para iniciar o faturamento.</p></div>}</section>
    {selectedSale && <div className="modal-backdrop"><form className="modal-card" onSubmit={bill}>
      <div className="modal-header"><div><p className="eyebrow">RECEBIMENTO DA VENDA</p><h3>Faturar venda #{selectedSale.quoteNumber}</h3></div><button type="button" className="icon-button" onClick={() => setSelectedSale(null)}><X /></button></div>
      <div className="billing-summary"><strong>{selectedSale.customerName}</strong><span>Total da venda: {money(selectedSale.totalCents / 100)}</span></div>
      <div className="form-grid">
        <label>Forma de pagamento<select value={billing.paymentMethod} onChange={event => setBilling({ ...billing, paymentMethod: event.target.value })}><option value="pix">PIX</option><option value="boleto">Boleto</option><option value="transfer">Transferência</option><option value="cash">Dinheiro</option><option value="card">Cartão</option><option value="other">Outro</option></select></label>
        <label>Entrada obrigatória (50%)<input type="text" value={money(downPaymentPreview / 100)} readOnly /><small>Será lançada como recebida hoje (50% à vista).</small></label>
        <label>Vencimento do saldo (entrega/instalação)<input type="date" value={billing.dueDate} onChange={event => setBilling({ ...billing, dueDate: event.target.value })} required /><small>O restante será lançado como a receber, para a entrega/instalação.</small></label>
        <label>Parcelas do saldo<input type="number" min="1" max="120" step="1" value={billing.installmentCount} onChange={event => setBilling({ ...billing, installmentCount: event.target.value })} required /><small>De 1 a 120 parcelas mensais.</small></label>
      </div>
      <div className="billing-totals"><span>Entrada recebida: <strong>{money(downPaymentPreview / 100)}</strong></span><span>Restante a receber na entrega: <strong>{money(balancePreview / 100)}</strong></span></div>
      <div className="modal-actions"><button type="button" className="secondary" onClick={() => setSelectedSale(null)}>Cancelar</button><button className="primary" disabled={busy}>{busy ? 'Faturando...' : 'Confirmar faturamento'}</button></div>
    </form></div>}
  </main>;
}

const blankCustomer: Omit<Customer, '_id'> = { type: 'individual', name: '' };
function CustomersPage() {
  const [customers, setCustomers] = useState<Customer[]>([]), [search, setSearch] = useState(''), [form, setForm] = useState<(Omit<Customer, '_id'> & { _id?: string }) | null>(null), [busy, setBusy] = useState(false), [loadingCnpj, setLoadingCnpj] = useState(false), [cnpjMessage, setCnpjMessage] = useState(''), [error, setError] = useState(''); const [historyCustomer, setHistoryCustomer] = useState<Customer | null>(null), [history, setHistory] = useState<CustomerHistory | null>(null), [historyBusy, setHistoryBusy] = useState(false);
  async function load() { setCustomers(await request<Customer[]>(`/customers${search ? `?search=${encodeURIComponent(search)}` : ''}`)); }
  useEffect(() => { load().catch(e => setError(e instanceof Error ? e.message : 'Erro ao carregar clientes.')); }, [search]);
  function change(key: keyof Omit<Customer, '_id'>, value: string) { setForm(current => current ? { ...current, [key]: value } : current); }
  async function openHistory(customer: Customer) { setHistoryCustomer(customer); setHistory(null); setHistoryBusy(true); try { setHistory(await request<CustomerHistory>(`/customers/${customer._id}/history`)); } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível carregar o histórico.'); setHistoryCustomer(null); } finally { setHistoryBusy(false); } }
  async function lookupCnpj() { if (!form) return; const cnpj = (form.document ?? '').replace(/\D/g, ''); if (cnpj.length !== 14) { setCnpjMessage('Digite os 14 dígitos do CNPJ.'); return; } setLoadingCnpj(true); setCnpjMessage('Consultando dados cadastrais...'); setError(''); try { const data = await request<Partial<Customer> & { tradeName?: string }>(`/companies/cnpj/${cnpj}`); setForm(current => current ? { ...current, type: 'company', document: data.document ?? cnpj, name: data.name || current.name, phone: data.phone || current.phone, email: data.email || current.email, zipCode: data.zipCode || current.zipCode, address: data.address || current.address, number: data.number || current.number, complement: data.complement || current.complement, neighborhood: data.neighborhood || current.neighborhood, city: data.city || current.city, state: data.state || current.state } : current); setCnpjMessage('Dados encontrados. Confira antes de salvar.'); } catch (e) { setCnpjMessage(''); setError(e instanceof Error ? e.message : 'Não foi possível consultar o CNPJ.'); } finally { setLoadingCnpj(false); } }
  async function save(e: React.FormEvent) { e.preventDefault(); if (!form) return; setBusy(true); setError(''); try { const method = form._id ? 'PUT' : 'POST'; const path = form._id ? `/customers/${form._id}` : '/customers'; const { _id, ...payload } = form; await request(path, { method, body: JSON.stringify(payload) }); setForm(null); await load(); } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível salvar.'); } finally { setBusy(false); } }
  async function remove(id: string) { if (!confirm('Remover este cliente?')) return; setError(''); try { await request(`/customers/${id}`, { method: 'DELETE' }); await load(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível excluir o cliente.'); } }
  return <main className="content"><section className="page-toolbar"><div><p className="eyebrow">RELACIONAMENTO</p><h2>Seus clientes</h2><p className="page-subtitle">Centralize os dados e o histórico de cada cliente.</p></div><button className="primary" onClick={() => setForm(blankCustomer)}><Plus size={18} /> Novo cliente</button></section><div className="list-tools"><div className="search-box"><Search size={17} /><input placeholder="Buscar por nome, e-mail ou documento" value={search} onChange={e => setSearch(e.target.value)} /></div><span>{customers.length} cliente{customers.length === 1 ? '' : 's'}</span></div>{error && <div className="error">{error}</div>}<section className="customer-list">{customers.length ? customers.map(customer => <article className="customer-card" key={customer._id}><div className="customer-avatar">{customer.type === 'company' ? <Building2 size={20} /> : <Users size={20} />}</div><div className="customer-main"><strong>{customer.name}</strong><small>{customer.document || 'Documento não informado'}</small></div><div className="customer-contact"><span>{customer.email || 'Sem e-mail'}</span><span>{customer.phone || 'Sem telefone'}</span></div><button className="history-button" title="Ver histórico" onClick={() => openHistory(customer)}><Receipt size={15} /> Histórico</button><button className="icon-button" title="Editar" onClick={() => setForm(customer)}><Pencil size={17} /></button><button className="icon-button danger" title="Remover" onClick={() => remove(customer._id)}><Trash2 size={17} /></button></article>) : <div className="empty-list"><Users size={30} /><strong>Nenhum cliente cadastrado</strong><p>Comece adicionando seu primeiro cliente.</p><button className="primary" onClick={() => setForm(blankCustomer)}>Cadastrar cliente</button></div>}</section>{form && <div className="modal-backdrop"><form className="modal-card" onSubmit={save}><div className="modal-header"><div><p className="eyebrow">{form._id ? 'EDITAR CADASTRO' : 'NOVO CADASTRO'}</p><h3>{form._id ? 'Editar cliente' : 'Adicionar cliente'}</h3></div><button type="button" className="icon-button" onClick={() => setForm(null)}><X /></button></div><div className="form-grid"><label>Tipo<select value={form.type} onChange={e => change('type', e.target.value)}><option value="individual">Pessoa física</option><option value="company">Pessoa jurídica</option></select></label><label className="wide">Nome completo ou razão social<input value={form.name} onChange={e => change('name', e.target.value)} required /></label><label className="cnpj-field">CPF/CNPJ<input value={form.document ?? ''} onChange={e => change('document', e.target.value)} onBlur={() => form.type === 'company' && lookupCnpj()} placeholder="Digite o CNPJ para buscar automaticamente" />{form.type === 'company' && <button type="button" className="lookup-button" onClick={lookupCnpj} disabled={loadingCnpj}>{loadingCnpj ? 'Consultando...' : 'Buscar dados do CNPJ'}</button>}{cnpjMessage && <small className="lookup-message">{cnpjMessage}</small>}</label><label>Telefone<input value={form.phone ?? ''} onChange={e => change('phone', e.target.value)} /></label><label>WhatsApp<input value={form.whatsapp ?? ''} onChange={e => change('whatsapp', e.target.value)} /></label><label>E-mail<input type="email" value={form.email ?? ''} onChange={e => change('email', e.target.value)} /></label><label>CEP<input value={form.zipCode ?? ''} onChange={e => change('zipCode', e.target.value)} /></label><label className="wide">Endereço<input value={form.address ?? ''} onChange={e => change('address', e.target.value)} /></label><label>Número<input value={form.number ?? ''} onChange={e => change('number', e.target.value)} /></label><label>Complemento<input value={form.complement ?? ''} onChange={e => change('complement', e.target.value)} /></label><label>Bairro<input value={form.neighborhood ?? ''} onChange={e => change('neighborhood', e.target.value)} /></label><label>Cidade<input value={form.city ?? ''} onChange={e => change('city', e.target.value)} /></label><label>Estado<input maxLength={2} value={form.state ?? ''} onChange={e => change('state', e.target.value)} /></label><label className="wide">Observações<textarea value={form.notes ?? ''} onChange={e => change('notes', e.target.value)} /></label></div>{error && <div className="error">{error}</div>}<div className="modal-actions"><button type="button" className="secondary" onClick={() => setForm(null)}>Cancelar</button><button className="primary" disabled={busy}>{busy ? 'Salvando...' : 'Salvar cliente'}</button></div></form></div>}{historyCustomer && <div className="modal-backdrop"><div className="modal-card history-card"><div className="modal-header"><div><p className="eyebrow">RELACIONAMENTO</p><h3>Histórico de {historyCustomer.name}</h3></div><button type="button" className="icon-button" onClick={() => setHistoryCustomer(null)}><X /></button></div>{historyBusy ? <p>Carregando histórico...</p> : history && <><div className="history-summary"><div><small>Orçamentos</small><strong>{history.quotes.length}</strong></div><div><small>Serviços/vendas</small><strong>{history.sales.length}</strong></div><div><small>Movimentações</small><strong>{history.transactions.length}</strong></div></div><section className="history-section"><h4>Orçamentos</h4>{history.quotes.length ? history.quotes.map(q => <div className="history-row" key={q._id}><span>#{q.number} · {q.projectDescription || 'Sem descrição'}</span><strong>{money(q.finalCents / 100)}</strong><small>{q.status === 'pending' ? 'Pendente' : q.status === 'approved' ? 'Aprovado' : q.status}</small></div>) : <p>Sem orçamentos.</p>}</section><section className="history-section"><h4>Serviços e vendas</h4>{history.sales.length ? history.sales.map(s => <div className="history-row" key={s._id}><span>Venda #{s.quoteNumber}</span><strong>{money(s.totalCents / 100)}</strong><small>{saleStatusLabel(s)}</small></div>) : <p>Sem serviços faturados.</p>}</section><section className="history-section"><h4>Financeiro</h4>{history.transactions.length ? history.transactions.map(t => <div className="history-row" key={t._id}><span>{t.description}</span><strong>{money(t.amountCents / 100)}</strong><small>{t.type === 'receivable' ? 'A receber' : 'A pagar'} · {t.status === 'paid' ? 'Pago' : t.status === 'open' ? 'Em aberto' : 'Cancelado'}</small></div>) : <p>Sem movimentações.</p>}</section></>}</div></div>}</main>;
}

const defaultSettings: CompanySettings = { tradeName: 'Coli Marcenaria', defaultQuoteValidityDays: 10 };
function SettingsPage() {
  const [form, setForm] = useState<CompanySettings>(defaultSettings);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [aiProvider, setAiProvider] = useState<AiProvider>('openai');
  const [aiProviders, setAiProviders] = useState<Record<AiProvider, AiProviderConfig>>({
    openai: { configured: false, masked: '' },
    gemini: { configured: false, masked: '' },
  });
  const [aiKey, setAiKey] = useState('');
  const [aiSaved, setAiSaved] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const activeAi = aiProviders[aiProvider];

  useEffect(() => {
    Promise.all([
      request<CompanySettings>('/settings/company'),
      request<AiSettings>('/settings/ai'),
    ]).then(([settings, ai]) => {
      setForm(settings);
      setAiProvider(ai.provider);
      setAiProviders(ai.providers);
    }).catch(e => setError(e instanceof Error ? e.message : 'Erro ao carregar configurações.'));
  }, []);

  function change(key: keyof CompanySettings, value: string | number) {
    setForm(current => ({ ...current, [key]: value }));
    setSaved(false);
  }

  function handleLogo(file?: File) {
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Use uma imagem PNG, JPG ou WebP.');
      return;
    }
    if (file.size > 1024 * 1024) {
      setError('A logo deve ter no máximo 1 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setForm(current => ({ ...current, logoDataUrl: String(reader.result) }));
      setSaved(false);
      setError('');
    };
    reader.readAsDataURL(file);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      await request('/settings/company', { method: 'PUT', body: JSON.stringify(form) });
      if (form.logoDataUrl) localStorage.setItem('coli_logo', form.logoDataUrl);
      setSaved(true);
      setTimeout(() => setSaved(false), 4500);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível salvar.');
    }
  }

  async function saveAiKey() {
    setAiBusy(true);
    setError('');
    try {
      const result = await request<AiSettings>('/settings/ai', {
        method: 'PUT',
        body: JSON.stringify({ provider: aiProvider, apiKey: aiKey.trim() }),
      });
      setAiProvider(result.provider);
      setAiProviders(result.providers);
      setAiKey('');
      setAiSaved(true);
      setTimeout(() => setAiSaved(false), 4500);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível salvar a chave da IA.');
    } finally {
      setAiBusy(false);
    }
  }

  return <main className="content">
    {saved && <div className="save-toast" role="status"><CheckCircle2 size={20} /><div><strong>Configurações salvas</strong><span>Suas alterações foram atualizadas com sucesso.</span></div><button className="toast-close" onClick={() => setSaved(false)}><X size={16} /></button></div>}
    <section className="page-toolbar"><div><p className="eyebrow">PERSONALIZAÇÃO</p><h2>Configurações gerais</h2><p className="page-subtitle">Esses dados aparecem nos documentos e mensagens da marcenaria.</p></div></section>
    <form className="settings-form" onSubmit={save}>
      <section className="settings-section logo-section">
        <div className="section-title"><Building2 size={19} /><div><h3>Identidade visual</h3><p>Esta logo será usada no sistema e nos orçamentos.</p></div></div>
        <div className="logo-upload"><div className="logo-preview"><img src={form.logoDataUrl || '/coli-marcenaria.jpg'} alt="Logo da Coli Marcenaria" /></div><div><label className="upload-button">{form.logoDataUrl ? 'Trocar logotipo' : 'Adicionar logotipo'}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e => handleLogo(e.target.files?.[0])} /></label><small>PNG, JPG ou WebP, até 1 MB.</small></div></div>
      </section>
      <section className="settings-section ai-settings">
        <div className="section-title"><Settings size={19} /><div><h3>Integração com IA</h3><p>Escolha o provedor para ler boletos por foto, câmera ou PDF.</p></div></div>
        <div>
          <label className="wide">Provedor de IA
            <select value={aiProvider} onChange={e => {
              const provider = e.target.value;
              if (provider === 'openai' || provider === 'gemini') {
                setAiProvider(provider);
                setAiKey('');
                setAiSaved(false);
              }
            }}>
              <option value="openai">OpenAI</option>
              <option value="gemini">Google Gemini</option>
            </select>
          </label>
          <label className="wide">{aiProvider === 'gemini' ? 'Chave da API Google Gemini' : 'Chave da API OpenAI'}
            <input type="password" value={aiKey} onChange={e => setAiKey(e.target.value)} placeholder={activeAi.configured ? activeAi.masked || 'Chave configurada no servidor' : aiProvider === 'gemini' ? 'Cole sua chave Google AI' : 'Cole sua chave sk-...'} autoComplete="off" />
          </label>
          <small className="settings-help">{activeAi.configured ? `Chave configurada${activeAi.masked ? `: ${activeAi.masked}` : ' no servidor'}. Digite uma nova chave para substituir.` : 'A chave fica protegida no backend e não é exibida novamente.'}</small>
          <div className="save-bar ai-save-bar">
            <span>{aiSaved ? 'Provedor de IA salvo com segurança.' : 'As chaves são armazenadas criptografadas no backend.'}</span>
            <button type="button" className="primary" onClick={saveAiKey} disabled={aiBusy || (!aiKey.trim() && !activeAi.configured)}>{aiBusy ? 'Salvando...' : aiKey.trim() ? 'Salvar chave e provedor' : 'Usar provedor configurado'}</button>
          </div>
        </div>
      </section>
      <section className="settings-section">
        <div className="section-title"><Building2 size={19} /><div><h3>Dados da empresa</h3><p>Informações básicas do seu negócio.</p></div></div>
        <div className="form-grid">
          <label>Nome fantasia<input value={form.tradeName} onChange={e => change('tradeName', e.target.value)} required /></label>
          <label>Razão social<input value={form.legalName ?? ''} onChange={e => change('legalName', e.target.value)} /></label>
          <label>CNPJ<input value={form.document ?? ''} onChange={e => change('document', e.target.value)} /></label>
          <label>Telefone<input value={form.phone ?? ''} onChange={e => change('phone', e.target.value)} /></label>
          <label>E-mail<input type="email" value={form.email ?? ''} onChange={e => change('email', e.target.value)} /></label>
          <label className="wide"><span><MapPin size={13} /> Endereço</span><input value={form.address ?? ''} onChange={e => change('address', e.target.value)} /></label>
        </div>
      </section>
      <section className="settings-section">
        <div className="section-title"><FileText size={19} /><div><h3>Padrões dos orçamentos</h3><p>Usados automaticamente ao criar uma proposta.</p></div></div>
        <div className="form-grid">
          <label>Validade padrão (dias)<input type="number" min={1} value={form.defaultQuoteValidityDays} onChange={e => change('defaultQuoteValidityDays', Number(e.target.value))} /></label>
          <label>Prazo de entrega padrão<input value={form.defaultDeliveryTime ?? ''} onChange={e => change('defaultDeliveryTime', e.target.value)} placeholder="Ex.: 45 dias úteis" /></label>
          <label className="wide">Mensagem de apresentação<textarea value={form.quoteIntro ?? ''} onChange={e => change('quoteIntro', e.target.value)} /></label>
          <label className="wide">Condições de pagamento padrão<textarea value={form.defaultPaymentTerms ?? ''} onChange={e => change('defaultPaymentTerms', e.target.value)} /></label>
          <label className="wide">Texto padrão de garantia<textarea value={form.warrantyText ?? ''} onChange={e => change('warrantyText', e.target.value)} /></label>
          <label className="wide">Mensagem de agradecimento<textarea value={form.quoteThanks ?? ''} onChange={e => change('quoteThanks', e.target.value)} /></label>
        </div>
      </section>
      <section className="settings-section">
        <div className="section-title"><WalletCards size={19} /><div><h3>Recebimentos</h3><p>Dados que podem aparecer nos PDFs.</p></div></div>
        <div className="form-grid"><label>Chave PIX<input value={form.pixKey ?? ''} onChange={e => change('pixKey', e.target.value)} /></label><label className="wide">Dados bancários<textarea value={form.bankDetails ?? ''} onChange={e => change('bankDetails', e.target.value)} /></label></div>
      </section>
      {error && <div className="error">{error}</div>}
      <div className="save-bar"><span>{saved ? 'Configurações salvas com sucesso.' : 'As alterações ficam disponíveis para os próximos orçamentos.'}</span><button className="primary"><CheckCircle2 size={17} /> Salvar configurações</button></div>
    </form>
  </main>;
}

type DashboardPeriod = { mode: 'month' | 'year' | 'custom'; from: string; to: string };
const localDateInput = (date: Date) => { const year = date.getFullYear(); const month = String(date.getMonth() + 1).padStart(2, '0'); const day = String(date.getDate()).padStart(2, '0'); return `${year}-${month}-${day}`; };
const dashboardPeriodFor = (mode: DashboardPeriod['mode']): DashboardPeriod => { const now = new Date(); if (mode === 'year') return { mode, from: `${now.getFullYear()}-01-01`, to: `${now.getFullYear()}-12-31` }; return { mode, from: localDateInput(new Date(now.getFullYear(), now.getMonth(), 1)), to: localDateInput(new Date(now.getFullYear(), now.getMonth() + 1, 0)) }; };

function App() {
  const [token, setToken] = useState(() => localStorage.getItem('marcenaria_token'));
  const [page, setPage] = useState<Page>('dashboard');
  const [summary, setSummary] = useState(empty);
  const [summaryError, setSummaryError] = useState('');
  const [period, setPeriod] = useState<DashboardPeriod>(() => dashboardPeriodFor('month'));
  const [menu, setMenu] = useState(false);

  useEffect(() => {
    if (!token) return;
    setSummaryError('');
    request<unknown>(`/dashboard/summary?from=${period.from}&to=${period.to}`)
      .then(value => {
        if (!isDashboardSummary(value)) {
          throw new Error('A API retornou um resumo incompleto. Confira se VITE_API_URL aponta para a versão atual do backend.');
        }
        setSummary(value);
      })
      .catch(error => {
        if (error instanceof ApiError && error.status === 401) {
          localStorage.removeItem('marcenaria_token');
          setToken(null);
          return;
        }
        setSummaryError(error instanceof Error ? error.message : 'Não foi possível carregar os indicadores.');
      });
  }, [token, period]);

  if (!token) return <Auth onLogin={() => setToken(localStorage.getItem('marcenaria_token'))} />;
  const current = nav.find(i => i.id === page)!;
  const content = page === 'dashboard'
    ? <Dashboard summary={summary} setPage={setPage} period={period} setPeriod={setPeriod} />
    : page === 'quotes'
      ? <QuotesPage />
      : page === 'sales'
        ? <SalesPage />
        : page === 'finance'
          ? <FinancePage />
          : page === 'customers'
            ? <CustomersPage />
            : page === 'settings'
              ? <SettingsPage />
              : <div className="empty-page"><current.icon size={42} /><h2>{current.label}</h2><p>Este módulo será desenvolvido na próxima etapa.</p><button className="primary" onClick={() => setPage('dashboard')}>Voltar ao dashboard</button></div>;

  return <div className="app-shell">
    <aside className={menu ? 'sidebar open' : 'sidebar'}>
      <div className="sidebar-brand"><LogoMark small /><span>Coli<br /><strong>Marcenaria</strong></span><button className="close-menu" onClick={() => setMenu(false)}><X size={18} /></button></div>
      <nav>{nav.map(({ id, label, icon: Icon }) => <button className={page === id ? 'nav-item active' : 'nav-item'} key={id} onClick={() => { setPage(id); setMenu(false); }}><Icon size={19} />{label}</button>)}</nav>
      <div className="sidebar-bottom">
        <div className="help-card"><p>Precisa de ajuda?</p><small>Veja como aproveitar melhor o sistema.</small><ChevronRight size={16} /></div>
        <button className="nav-item" onClick={() => { localStorage.removeItem('marcenaria_token'); setToken(null); }}><LogOut size={18} />Sair</button>
      </div>
    </aside>
    <div className="main">
      <header>
        <button className="menu-button" onClick={() => setMenu(true)}><Menu /></button>
        <div><p className="breadcrumb">Coli Marcenaria / <strong>{current.label}</strong></p><h1>{current.label}</h1></div>
        <div className="header-actions"><button className="icon-button"><Bell size={19} /></button><LogoMark small /></div>
      </header>
      {page === 'dashboard' && summaryError && <div className="error" role="alert">{summaryError}</div>}
      {content}
    </div>
  </div>;
}

function ForecastChart({ days }: { days?: DashboardSummary['cashFlowMonth'] }) {
  const cashFlowDays = days ?? [];
  const weeks = Array.from({ length: Math.ceil(cashFlowDays.length / 7) }, (_, index) => {
    const daysInWeek = cashFlowDays.slice(index * 7, index * 7 + 7);
    const startDate = new Date(`${daysInWeek[0].date}T12:00:00`);
    const endDate = new Date(`${daysInWeek[daysInWeek.length - 1].date}T12:00:00`);
    const startParts = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short' }).formatToParts(startDate);
    const endParts = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short' }).formatToParts(endDate);
    const part = (parts: Intl.DateTimeFormatPart[], type: string) => parts.find(item => item.type === type)?.value ?? '';
    const startLabel = `${part(startParts, 'day')} ${part(startParts, 'month').replace('.', '')}`;
    const endDay = part(endParts, 'day');
    const endMonth = part(endParts, 'month').replace('.', '');
    const startMonth = part(startParts, 'month').replace('.', '');

    return {
      label: startMonth === endMonth ? `${part(startParts, 'day')}–${endDay} ${endMonth}` : `${startLabel}–${endDay} ${endMonth}`,
      realizedReceivableCents: daysInWeek.reduce((total, day) => total + day.realizedReceivableCents, 0),
      realizedPayableCents: daysInWeek.reduce((total, day) => total + day.realizedPayableCents, 0),
      forecastReceivableCents: daysInWeek.reduce((total, day) => total + day.forecastReceivableCents, 0),
      forecastPayableCents: daysInWeek.reduce((total, day) => total + day.forecastPayableCents, 0),
    };
  });
  const maxAmount = Math.max(0, ...weeks.flatMap(week => [
    week.realizedReceivableCents,
    week.realizedPayableCents,
    week.forecastReceivableCents,
    week.forecastPayableCents,
  ]));
  const scale = maxAmount || 1;
  const currency = (cents: number) => (cents / 100).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    notation: 'compact',
    maximumFractionDigits: 1,
  });
  const hasValues = maxAmount > 0;
  const description = weeks.map(week => `${week.label}: realizado, entradas ${currency(week.realizedReceivableCents)}, saídas ${currency(week.realizedPayableCents)}; previsto, entradas ${currency(week.forecastReceivableCents)}, saídas ${currency(week.forecastPayableCents)}`).join('; ');

  return <article className="panel forecast-panel">
    <div className="panel-heading">
      <div><h3>Fluxo de caixa do mês</h3><p>Valores realizados e lançamentos futuros do mês vigente</p></div>
      <span className="period-button">Este mês</span>
    </div>
    {days === undefined ? <p className="forecast-empty">O fluxo mensal ainda não está disponível nesta versão da API.</p> : hasValues ? <>
      <div className="forecast-chart" role="img" aria-label={`Fluxo de caixa agrupado por semana. ${description}`}>
        <div className="forecast-y-axis" aria-hidden="true">
          <span>{currency(maxAmount)}</span>
          <span>{currency(Math.round(maxAmount / 2))}</span>
          <span>{currency(0)}</span>
        </div>
        <div className="forecast-plot" aria-hidden="true">
          <span className="forecast-gridline" />
          <span className="forecast-gridline middle" />
          <span className="forecast-gridline bottom" />
          <div className="forecast-columns">
            {weeks.map(week => <div className="forecast-week" key={week.label}>
              <div className="forecast-bars">
                <span className="forecast-bar receive realized" style={{ height: week.realizedReceivableCents ? `${Math.max(week.realizedReceivableCents / scale * 100, 2)}%` : '0%' }} />
                <span className="forecast-bar receive forecast" style={{ height: week.forecastReceivableCents ? `${Math.max(week.forecastReceivableCents / scale * 100, 2)}%` : '0%' }} />
                <span className="forecast-bar payable realized" style={{ height: week.realizedPayableCents ? `${Math.max(week.realizedPayableCents / scale * 100, 2)}%` : '0%' }} />
                <span className="forecast-bar payable forecast" style={{ height: week.forecastPayableCents ? `${Math.max(week.forecastPayableCents / scale * 100, 2)}%` : '0%' }} />
              </div>
              <span className="forecast-week-label">{week.label}</span>
            </div>)}
          </div>
        </div>
      </div>
      <div className="forecast-legend" aria-hidden="true">
        <span><i className="forecast-receivable-key realized" /> Entrada realizada</span>
        <span><i className="forecast-receivable-key forecast" /> Entrada prevista</span>
        <span><i className="forecast-payable-key realized" /> Saída realizada</span>
        <span><i className="forecast-payable-key forecast" /> Saída prevista</span>
      </div>
    </> : <p className="forecast-empty">Nenhuma movimentação registrada para este mês.</p>}
  </article>;
}

function QuoteFollowUps({ setPage }: { setPage: (page: Page) => void }) {
  const [followUps, setFollowUps] = useState<QuoteFollowUp[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    request<QuoteFollowUp[]>('/quotes/follow-ups')
      .then(setFollowUps)
      .catch(cause => setError(cause instanceof Error ? cause.message : 'Não foi possível carregar os acompanhamentos.'))
      .finally(() => setLoading(false));
  }, []);

  function daysSince(sentAt: string) {
    const sentTime = new Date(sentAt).getTime();
    return Number.isNaN(sentTime) ? 0 : Math.max(0, Math.floor((Date.now() - sentTime) / 86_400_000));
  }

  return <section className="panel quote-followups" aria-labelledby="quote-followups-title">
    <div className="panel-heading"><div><h3 id="quote-followups-title">Acompanhamento de orçamentos</h3><p>Dias desde o envio dos orçamentos que aguardam retorno.</p></div></div>
    {error ? <div className="error" role="alert">{error}</div> : loading ? <p className="followups-empty" role="status">Carregando acompanhamentos...</p> : followUps.length ? <div className="followups-list">{followUps.map(quote => {
      const days = daysSince(quote.sentAt);
      const number = quote.whatsapp || quote.phone;
      const reminder = `Olá, ${quote.customerName}! Tudo bem? Estou passando para saber se conseguiu analisar o orçamento #${quote.number}, no valor de ${money(quote.finalCents / 100)}. Fico à disposição para tirar dúvidas.`;
      return <article className="followup-row" key={quote._id}>
        <div className="followup-details"><strong>#{quote.number} · {quote.customerName}</strong><small>Enviado há {days} {days === 1 ? 'dia' : 'dias'} · {new Date(quote.sentAt).toLocaleDateString('pt-BR')} · {money(quote.finalCents / 100)}</small></div>
        {number ? <a className="followup-whatsapp" href={whatsappLink(number, reminder)} target="_blank" rel="noopener noreferrer"><Send size={15} /> Lembrar no WhatsApp</a> : <button className="followup-whatsapp" type="button" onClick={() => setPage('customers')}>Cadastrar WhatsApp</button>}
      </article>;
    })}</div> : <p className="followups-empty">Nenhum orçamento enviado aguardando retorno.</p>}
  </section>;
}

function Dashboard({ summary, setPage, period, setPeriod }: { summary: DashboardSummary; setPage: (page: Page) => void; period: DashboardPeriod; setPeriod: (period: DashboardPeriod) => void }) {
  const [calendarFilter, setCalendarFilter] = useState<CalendarFilter>('all');
  const projections = summary.projections ?? empty.projections!;
  const cards = [
    { title: 'Orcamentos', value: money(summary.pendingQuotes), note: `${summary.pendingQuotesCount} aguardando aprovacao`, Icon: FileText, tone: 'wood', projection: projections.pendingQuotes, projectionLabel: 'Validade em ate' },
    { title: 'A Receber', value: money(summary.receivableNext30Days), note: `Projecao de 30 dias | Total em aberto: ${money(summary.receivable)}`, Icon: WalletCards, tone: 'blue', filter: 'receivable' as CalendarFilter, projection: projections.receivable, projectionLabel: 'Projecao' },
    { title: 'Vendas Recebidas', value: money(summary.billedSales), note: 'Recebido no periodo selecionado', Icon: CircleDollarSign, tone: 'green', projection: projections.billedSales, projectionLabel: 'Ultimos' },
    { title: 'A Pagar', value: money(summary.payableNext30Days), note: `Projecao de 30 dias | Total em aberto: ${money(summary.payable)}`, Icon: Receipt, tone: 'orange', filter: 'payable' as CalendarFilter, projection: projections.payable, projectionLabel: 'Projecao' },
  ];
  function showProjection(filter: CalendarFilter) {
    setCalendarFilter(filter);
    document.getElementById('dashboard-calendar')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  return <main className="content">
    <section className="welcome"><div><p className="eyebrow">VISAO GERAL</p><h2>Bom dia, vamos cuidar<br />do seu negocio?</h2></div><button className="primary" type="button" onClick={() => setPage('quotes')}><Plus size={18} /> Novo orcamento</button></section>
    <div className="dashboard-period"><div><strong>Filtrar dashboard</strong><small>Escolha o periodo para atualizar os indicadores.</small></div><select value={period.mode} onChange={(event) => setPeriod(dashboardPeriodFor(event.target.value as DashboardPeriod['mode']))}><option value="month">Este mes</option><option value="year">Este ano</option><option value="custom">Periodo personalizado</option></select>{period.mode === 'custom' && <><input type="date" aria-label="Data inicial" value={period.from} onChange={(event) => setPeriod({ ...period, from: event.target.value })} /><span>ate</span><input type="date" aria-label="Data final" value={period.to} onChange={(event) => setPeriod({ ...period, to: event.target.value })} /></>}</div>
    <div className="metric-grid">{cards.map(({ title, value, note, Icon, tone, filter, projection, projectionLabel }) => <article className="metric-card" key={title}><div className={`metric-icon ${tone}`}><Icon size={21} /></div><p>{title}</p><strong>{value}</strong><small>{note}</small><div className="metric-projection" aria-label={`${projectionLabel} 30, 60 e 90 dias de ${title}`}><span>{projectionLabel}</span><span>30 dias<strong>{money(projection.days30)}</strong></span><span>60 dias<strong>{money(projection.days60)}</strong></span><span>90 dias<strong>{money(projection.days90)}</strong></span></div>{filter && <button className="projection-link" type="button" onClick={() => showProjection(filter)}>Conferir no calendario <ChevronRight size={14} /></button>}</article>)}</div>
    <QuoteFollowUps setPage={setPage} />
    <div id="dashboard-calendar"><DashboardCalendar filter={calendarFilter} onFilterChange={setCalendarFilter} /></div>
    <section className="dashboard-grid"><ForecastChart days={summary.cashFlowMonth} />
      <article className="panel shortcuts"><div className="panel-heading"><div><h3>Acesso rapido</h3><p>O que voce deseja fazer?</p></div></div>{[['Novo orcamento', 'Crie uma proposta para seu cliente.', FileText, 'quotes'], ['Nova despesa', 'Registre uma conta a pagar.', Receipt, 'finance'], ['Novo cliente', 'Cadastre um novo cliente.', Users, 'customers']].map(([label, description, Icon, target]) => <button className="shortcut" key={label as string} type="button" onClick={() => setPage(target as Page)}><span className="shortcut-icon"><Icon size={18} /></span><span><strong>{label as string}</strong><small>{description as string}</small></span><ChevronRight size={17} /></button>)}</article>
    </section>
    <section className="bottom-grid"><article className="notice-card"><div className="notice-icon"><CheckCircle2 size={22} /></div><div><strong>Comece pelo seu primeiro orcamento</strong><p>Cadastre clientes e transforme oportunidades em vendas.</p></div><button type="button" onClick={() => setPage('customers')}>Cadastrar cliente <ArrowRight size={16} /></button></article><article className="panel balance"><div><p>Saldo realizado</p><strong>{money(summary.realizedBalance)}</strong><small>Entradas menos saidas efetivadas</small></div><div className="balance-icon"><CircleDollarSign size={24} /></div></article></section>
  </main>;
}
export default App;
