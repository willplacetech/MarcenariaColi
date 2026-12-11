export type ForecastAggregateRow = {
  _id: {
    date: string;
    type: 'receivable' | 'payable';
  };
  total: number;
};

export type ForecastDay = {
  date: string;
  receivableCents: number;
  payableCents: number;
};

function dateKey(date: Date) {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function buildForecastSeries(startDate: Date, rows: readonly ForecastAggregateRow[]): ForecastDay[] {
  const days = Array.from({ length: 30 }, (_, index) => {
    const date = new Date(startDate);
    date.setUTCDate(date.getUTCDate() + index);
    return { date: dateKey(date), receivableCents: 0, payableCents: 0 };
  });
  const daysByDate = new Map(days.map(day => [day.date, day]));

  for (const row of rows) {
    // Contas vencidas continuam exigíveis: entram no primeiro dia (hoje),
    // em vez de sumirem da projeção de 30 dias.
    const day = row._id.date < days[0].date ? days[0] : daysByDate.get(row._id.date);
    if (!day) continue;

    if (row._id.type === 'receivable') day.receivableCents += row.total;
    else day.payableCents += row.total;
  }

  return days;
}
