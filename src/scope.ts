/** Whole days, weeks or months. An offset of 0 is the current one, -1 the one before. */
export type Scope = { unit: "day" | "week" | "month"; offset: number };

export const quickDates = [
  { key: "today", unit: "day", offset: 0 },
  { key: "yesterday", unit: "day", offset: -1 },
  { key: "week", unit: "week", offset: 0 },
  { key: "lastWeek", unit: "week", offset: -1 },
  { key: "month", unit: "month", offset: 0 },
  { key: "lastMonth", unit: "month", offset: -1 },
] as const satisfies (Scope & { key: string })[];

/** The first and the last day. Weeks start on Monday. */
export function range({ unit, offset }: Scope, today: Date): [Date, Date] {
  const year = today.getFullYear();
  const month = today.getMonth();
  if (unit === "month")
    return [new Date(year, month + offset, 1), new Date(year, month + offset + 1, 0)];
  const day = today.getDate();
  if (unit === "day") {
    const date = new Date(year, month, day + offset);
    return [date, date];
  }
  const monday = day - ((today.getDay() + 6) % 7) + offset * 7;
  return [new Date(year, month, monday), new Date(year, month, monday + 6)];
}

/** The local calendar day as YYYY-MM-DD. */
export function isoDay(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
