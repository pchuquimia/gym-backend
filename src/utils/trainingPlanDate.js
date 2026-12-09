const calendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/La_Paz",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function trainingPlanDayBoundary(now = new Date()) {
  const parts = Object.fromEntries(
    calendar.formatToParts(now).map(({ type, value }) => [type, value]),
  );
  return new Date(`${parts.year}-${parts.month}-${parts.day}T00:00:00Z`);
}

export function parseTrainingPlanDate(value) {
  if (typeof value !== "string") return null;
  const key = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  const date = new Date(`${key}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== key)
    return null;
  if (value !== key && !/^T\d{2}:\d{2}/.test(value.slice(10))) return null;
  return Number.isNaN(Date.parse(value)) ? null : date;
}
