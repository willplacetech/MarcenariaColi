import { useEffect, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Clock, Pencil, Plus, Trash2, X } from 'lucide-react';
import { request } from './api';

export type CalendarFilter = 'all' | 'appointments' | 'receivable' | 'payable';

type Customer = { _id: string; name: string };
type Appointment = { _id: string; customerId: string; customerName: string; title: string; scheduledAt: string; notes?: string; status: 'scheduled' | 'completed' | 'cancelled' };
type Transaction = { _id: string; type: 'receivable' | 'payable'; description: string; amountCents: number; dueDate: string; status: 'open' | 'paid' | 'cancelled'; contactName?: string };
type AppointmentForm = { customerId: string; title: string; scheduledAt: string; notes: string; status: Appointment['status'] };

const filters: { id: CalendarFilter; label: string }[] = [
  { id: 'all', label: 'Tudo' },
  { id: 'appointments', label: 'Agendamentos' },
  { id: 'receivable', label: 'A receber' },
  { id: 'payable', label: 'A pagar' },
];
const dateKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const parseLocalDate = (key: string) => {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year, month - 1, day);
};
const localDateTimeInput = (value: string) => {
  const date = new Date(value);
  return `${dateKey(date)}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
};
const money = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export default function DashboardCalendar({ filter, onFilterChange }: { filter: CalendarFilter; onFilterChange: (filter: CalendarFilter) => void }) {
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [selectedDay, setSelectedDay] = useState(() => dateKey(new Date()));
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [form, setForm] = useState<AppointmentForm | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [dayDetailsOpen, setDayDetailsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const dayDetailsRef = useRef<HTMLElement | null>(null);
  const dayTriggerRef = useRef<HTMLButtonElement | null>(null);

  const monthKey = `${month.getFullYear()}-${month.getMonth()}`;
  const visibleMonths = Array.from({ length: 3 }, (_, index) => new Date(month.getFullYear(), month.getMonth() + index, 1));
  const visibleRangeEnd = new Date(month.getFullYear(), month.getMonth() + 3, 1);
  const firstMonthLabel = visibleMonths[0].toLocaleDateString('pt-BR', { month: 'long' });
  const lastMonthLabel = visibleMonths[2].toLocaleDateString('pt-BR', { month: 'long' });
  const monthRangeLabel = visibleMonths[0].getFullYear() === visibleMonths[2].getFullYear()
    ? `${firstMonthLabel} a ${lastMonthLabel} de ${visibleMonths[2].getFullYear()}`
    : `${firstMonthLabel} de ${visibleMonths[0].getFullYear()} a ${lastMonthLabel} de ${visibleMonths[2].getFullYear()}`;
  useEffect(() => {
    let active = true;
    const from = dateKey(month);
    const to = dateKey(new Date(month.getFullYear(), month.getMonth() + 3, 0));
    const appointmentsFrom = dateKey(new Date(month.getFullYear(), month.getMonth(), 0));
    const appointmentsTo = dateKey(new Date(month.getFullYear(), month.getMonth() + 3, 1));
    Promise.all([
      request<Appointment[]>(`/appointments?from=${appointmentsFrom}&to=${appointmentsTo}`),
      request<Transaction[]>(`/transactions?status=open&from=${from}&to=${to}`),
      request<Customer[]>('/customers'),
    ]).then(([appointmentData, transactionData, customerData]) => {
      if (!active) return;
      setAppointments(appointmentData.filter((item) => {
        const scheduled = new Date(item.scheduledAt);
        return scheduled >= month && scheduled < visibleRangeEnd;
      }));
      setTransactions(transactionData);
      setCustomers(customerData);
      setError('');
    }).catch((cause) => {
      if (active) setError(cause instanceof Error ? cause.message : 'Não foi possível carregar o calendário.');
    });
    return () => { active = false; };
  }, [monthKey, refresh]);
  useEffect(() => {
    if (!dayDetailsOpen) return;
    const dialog = dayDetailsRef.current;
    if (!dialog) return;
    const activeDialog: HTMLElement = dialog;

    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusable = () => Array.from(activeDialog.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    ));
    activeDialog.querySelector<HTMLButtonElement>('[data-close-day-details]')?.focus();

    function handleDialogKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setDayDetailsOpen(false);
        return;
      }
      if (event.key !== 'Tab') return;

      const items = focusable();
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (!activeDialog.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', handleDialogKeyDown);
    return () => {
      document.removeEventListener('keydown', handleDialogKeyDown);
      (dayTriggerRef.current ?? previousFocus)?.focus();
    };
  }, [dayDetailsOpen]);

  const daysByMonth = visibleMonths.map((visibleMonth) => {
    const monthStartOffset = visibleMonth.getDay();
    return Array.from({ length: 42 }, (_, index) => {
      const date = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth(), index - monthStartOffset + 1);
      return {
        date,
        key: dateKey(date),
        inMonth: date.getFullYear() === visibleMonth.getFullYear() && date.getMonth() === visibleMonth.getMonth(),
      };
    });
  });
  const appointmentsByDay = new Map<string, Appointment[]>();
  const transactionsByDay = new Map<string, Transaction[]>();
  appointments.forEach((item) => {
    const key = dateKey(new Date(item.scheduledAt));
    appointmentsByDay.set(key, [...(appointmentsByDay.get(key) ?? []), item]);
  });
  transactions.forEach((item) => {
    const key = item.dueDate.slice(0, 10);
    transactionsByDay.set(key, [...(transactionsByDay.get(key) ?? []), item]);
  });
  const monthTotals = visibleMonths.map((visibleMonth) => {
    const prefix = `${visibleMonth.getFullYear()}-${String(visibleMonth.getMonth() + 1).padStart(2, '0')}`;
    let receivableCents = 0;
    let payableCents = 0;
    transactions.forEach((item) => {
      if (!item.dueDate.startsWith(prefix)) return;
      if (item.type === 'receivable') receivableCents += item.amountCents;
      else payableCents += item.amountCents;
    });
    return { receivableCents, payableCents, balanceCents: receivableCents - payableCents };
  });
  const selectedAppointments = (appointmentsByDay.get(selectedDay) ?? []).filter((item) => filter === 'all' || filter === 'appointments');
  const selectedTransactions = (transactionsByDay.get(selectedDay) ?? []).filter((item) => filter === 'all' || filter === item.type);

  function startAppointment(appointment?: Appointment) {
    setEditingId(appointment?._id ?? null);
    setForm(appointment
      ? { customerId: appointment.customerId, title: appointment.title, scheduledAt: localDateTimeInput(appointment.scheduledAt), notes: appointment.notes ?? '', status: appointment.status }
      : { customerId: '', title: '', scheduledAt: `${selectedDay}T10:00`, notes: '', status: 'scheduled' });
    setError('');
  }

  async function saveAppointment(event: React.FormEvent) {
    event.preventDefault();
    if (!form) return;
    setBusy(true);
    setError('');
    try {
      const path = editingId ? `/appointments/${editingId}` : '/appointments';
      await request<Appointment>(path, { method: editingId ? 'PUT' : 'POST', body: JSON.stringify({ ...form, scheduledAt: new Date(form.scheduledAt).toISOString() }) });
      setForm(null);
      setEditingId(null);
      setRefresh((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível salvar o agendamento.');
    } finally {
      setBusy(false);
    }
  }

  async function deleteAppointment(appointment: Appointment) {
    if (!confirm(`Excluir o agendamento "${appointment.title}"?`)) return;
    try {
      await request<void>(`/appointments/${appointment._id}`, { method: 'DELETE' });
      setDayDetailsOpen(false);
      setRefresh((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível excluir o agendamento.');
    }
  }

  function changeMonth(amount: number) {
    const next = new Date(month.getFullYear(), month.getMonth() + amount, 1);
    setMonth(next);
    setSelectedDay(dateKey(next));
  }

  function countsForDay(key: string) {
    const dayAppointments = appointmentsByDay.get(key) ?? [];
    const dayTransactions = transactionsByDay.get(key) ?? [];
    return {
      appointments: dayAppointments.length,
      receivable: dayTransactions.filter((item) => item.type === 'receivable').length,
      payable: dayTransactions.filter((item) => item.type === 'payable').length,
    };
  }

  function showDayDetails(key: string, trigger: HTMLButtonElement) {
    setSelectedDay(key);
    const dayAppointments = (appointmentsByDay.get(key) ?? []).filter((item) => filter === 'all' || filter === 'appointments');
    const dayTransactions = (transactionsByDay.get(key) ?? []).filter((item) => filter === 'all' || filter === item.type);
    if (dayAppointments.length + dayTransactions.length === 0) return;
    dayTriggerRef.current = trigger;
    setDayDetailsOpen(true);
  }

  const selectedDateLabel = parseLocalDate(selectedDay).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <section className="panel calendar-panel" aria-labelledby="calendar-title">
      <div className="calendar-header">
        <div>
          <div className="calendar-title-row"><CalendarDays size={18} aria-hidden="true" /><h3 id="calendar-title">Agenda e vencimentos</h3></div>
          <p>Agendamentos e contas abertas nos próximos três meses</p>
        </div>
        <button className="primary calendar-add" type="button" onClick={() => startAppointment()}><Plus size={15} /> Agendar cliente</button>
      </div>
      <div className="calendar-controls">
        <div className="calendar-month">
          <button type="button" className="calendar-nav" aria-label="Mês anterior" onClick={() => changeMonth(-1)}><ChevronLeft size={17} /></button>
          <strong aria-live="polite">{monthRangeLabel}</strong>
          <button type="button" className="calendar-nav" aria-label="Próximo mês" onClick={() => changeMonth(1)}><ChevronRight size={17} /></button>
        </div>
        <div className="calendar-filters" aria-label="Filtrar calendário">
          {filters.map((item) => <button key={item.id} type="button" className={filter === item.id ? 'calendar-filter active' : 'calendar-filter'} aria-pressed={filter === item.id} onClick={() => onFilterChange(item.id)}>{item.label}</button>)}
        </div>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="calendar-months">
        {visibleMonths.map((visibleMonth, monthIndex) => {
          const monthLabel = visibleMonth.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
          return (
            <section className="calendar-month-view" key={`${visibleMonth.getFullYear()}-${visibleMonth.getMonth()}`} aria-label={monthLabel}>
              <h4>{monthLabel}</h4>
              <div className="calendar-month-totals" aria-label={`Entradas e saídas de ${monthLabel}`}>
                <span className="total-receivable">Entradas {money(monthTotals[monthIndex].receivableCents)}</span>
                <span className="total-payable">Saídas {money(monthTotals[monthIndex].payableCents)}</span>
                <span className={`total-balance ${monthTotals[monthIndex].balanceCents >= 0 ? 'positive' : 'negative'}`}>Saldo {money(monthTotals[monthIndex].balanceCents)}</span>
              </div>
              <div className="calendar-weekdays" aria-hidden="true">{['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((day) => <span key={day}>{day}</span>)}</div>
              <div className="calendar-grid" role="grid" aria-label={`Calendário de ${monthLabel}`}>
                {daysByMonth[monthIndex].map(({ date, key, inMonth }) => {
                  const counts = countsForDay(key);
                  const countText = [counts.appointments && `${counts.appointments} agendamentos`, counts.receivable && `${counts.receivable} contas a receber`, counts.payable && `${counts.payable} contas a pagar`].filter(Boolean).join(', ');
                  const isToday = key === dateKey(new Date());
                  return (
                    <button key={key} type="button" role="gridcell" className={`calendar-day${inMonth ? '' : ' outside'}${key === selectedDay ? ' selected' : ''}${isToday ? ' today' : ''}`} aria-label={`${date.toLocaleDateString('pt-BR')}${countText ? `: ${countText}` : ', sem eventos'}`} aria-selected={key === selectedDay} onClick={(event) => showDayDetails(key, event.currentTarget)}>
                      <span className="calendar-day-number">{date.getDate()}</span>
                      <span className="calendar-dots" aria-hidden="true">
                        {counts.appointments > 0 && <i className="appointment-dot" />}
                        {counts.receivable > 0 && <i className="receivable-dot" />}
                        {counts.payable > 0 && <i className="payable-dot" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
      {dayDetailsOpen && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setDayDetailsOpen(false); }}>
          <section className="modal-card calendar-day-dialog" role="dialog" aria-modal="true" aria-labelledby="calendar-day-title" ref={dayDetailsRef}>
            <div className="modal-header">
              <div><p className="eyebrow">COMPROMISSOS DO DIA</p><h3 id="calendar-day-title">{selectedDateLabel}</h3><p className="page-subtitle">{selectedAppointments.length + selectedTransactions.length} evento(s)</p></div>
              <button type="button" className="icon-button" aria-label="Fechar compromissos do dia" data-close-day-details onClick={() => setDayDetailsOpen(false)}><X size={19} /></button>
            </div>
            <div className="calendar-day-events" aria-live="polite">
              {error && <p className="error" role="alert">{error}</p>}
              {selectedAppointments.map((item) => (
                <div className="calendar-event appointment-event" key={`appointment-${item._id}`}>
                  <span className="event-time"><Clock size={13} />{new Date(item.scheduledAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
                  <div className="event-description"><strong>{item.title}</strong><small>{item.customerName}{item.status !== 'scheduled' ? ` · ${item.status === 'completed' ? 'Concluído' : 'Cancelado'}` : ''}</small></div>
                  <button type="button" className="icon-button" aria-label={`Editar ${item.title}`} onClick={() => { setDayDetailsOpen(false); startAppointment(item); }}><Pencil size={15} /></button>
                  <button type="button" className="icon-button danger" aria-label={`Excluir ${item.title}`} onClick={() => deleteAppointment(item)}><Trash2 size={15} /></button>
                </div>
              ))}
              {selectedTransactions.map((item) => (
                <div className={`calendar-event ${item.type}-event`} key={`${item.type}-${item._id}`}>
                  <span className="event-time">{item.type === 'receivable' ? 'A receber' : 'A pagar'}</span>
                  <div className="event-description"><strong>{item.description}</strong><small>{item.contactName || (item.type === 'receivable' ? 'Cliente' : 'Fornecedor')}</small></div>
                  <strong className="event-value">{money(item.amountCents)}</strong>
                </div>
              ))}
            </div>
            <div className="modal-actions">
              <button type="button" className="secondary" onClick={() => setDayDetailsOpen(false)}>Fechar</button>
              <button type="button" className="primary" onClick={() => { setDayDetailsOpen(false); startAppointment(); }}><Plus size={15} /> Agendar neste dia</button>
            </div>
          </section>
        </div>
      )}
      {form && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) { setForm(null); setEditingId(null); } }}>
          <section className="modal-card appointment-modal" role="dialog" aria-modal="true" aria-labelledby="appointment-form-title">
            <div className="modal-header"><div><h3 id="appointment-form-title">{editingId ? 'Editar agendamento' : 'Agendar cliente'}</h3><p className="page-subtitle">Defina o cliente, horário e detalhes da visita.</p></div><button type="button" className="icon-button" aria-label="Fechar" autoFocus onClick={() => { setForm(null); setEditingId(null); }}><X size={19} /></button></div>
            <form onSubmit={saveAppointment}>
              <div className="form-grid">
                <label className="wide">Cliente<select required value={form.customerId} onChange={(event) => setForm({ ...form, customerId: event.target.value })}><option value="">Selecione um cliente</option>{customers.map((customer) => <option key={customer._id} value={customer._id}>{customer.name}</option>)}</select></label>
                <label className="wide">Título<input required maxLength={120} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder="Ex.: Visita para medição" /></label>
                <label>Data e horário<input type="datetime-local" required value={form.scheduledAt} onChange={(event) => setForm({ ...form, scheduledAt: event.target.value })} /></label>
                <label>Status<select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value as Appointment['status'] })}><option value="scheduled">Agendado</option><option value="completed">Concluído</option><option value="cancelled">Cancelado</option></select></label>
                <label className="wide">Observações<textarea maxLength={1000} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></label>
              </div>
              <div className="modal-actions"><button type="button" className="secondary" onClick={() => { setForm(null); setEditingId(null); }}>Cancelar</button><button type="submit" className="primary" disabled={busy}>{busy ? 'Salvando...' : editingId ? 'Salvar alterações' : 'Criar agendamento'}</button></div>
            </form>
          </section>
        </div>
      )}
    </section>
  );
}
