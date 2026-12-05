export type MonthlyCashFlowAggregateRow = {
  _id: {
    date: string;
    type: 'receivable' | 'payable';
  };
  total: number;
};

export type MonthlyCashFlowDay = {
  date: string;
  realizedReceivableCents: number;
  realizedPayableCents: number;
  forecastReceivableCents: number;
  forecastPayableCents: number;
};

function dateKey(date: Date) {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function buildMonthlyCashFlowSeries(
  month: Date,
  realizedRows: readonly MonthlyCashFlowAggregateRow[],
  forecastRows: readonly MonthlyCashFlowAggregateRow[],
): MonthlyCashFlowDay[] {
  const year = month.getUTCFullYear();
  const monthIndex = month.getUTCMonth();
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const days = Array.from({ length: daysInMonth }, (_, index) => ({
    date: dateKey(new Date(Date.UTC(year, monthIndex, index + 1))),
    realizedReceivableCents: 0,
    realizedPayableCents: 0,
    forecastReceivableCents: 0,
    forecastPayableCents: 0,
  }));
  const daysByDate = new Map(days.map(day => [day.date, day]));

  for (const row of realizedRows) {
    const day = daysByDate.get(row._id.date);
    if (!day) continue;

    if (row._id.type === 'receivable') day.realizedReceivableCents += row.total;
    else day.realizedPayableCents += row.total;
  }
  for (const row of forecastRows) {
    const day = daysByDate.get(row._id.date);
    if (!day) continue;

    if (row._id.type === 'receivable') day.forecastReceivableCents += row.total;
    else day.forecastPayableCents += row.total;
  }

  return days;
}
