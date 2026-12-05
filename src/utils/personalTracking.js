const trackingLabels = {
  weight: ["Peso", "Registrar peso"],
  photos: ["Fotos de progreso", "Subir fotos"],
  measurements: ["Medidas corporales", "Actualizar medidas"],
};

export const personalTrackingIntervals = [0, 1, 7, 14, 30];

export const isPersonalTrackingSchedule = (value) =>
  Boolean(value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === Object.keys(trackingLabels).length &&
    Object.keys(trackingLabels).every((key) => personalTrackingIntervals.includes(value[key])));

export const buildPersonalTrackingMissions = ({ schedule, today, latestDates }) =>
  Object.entries(trackingLabels).flatMap(([type, [title, subtitle]]) => {
    const interval = schedule?.[type];
    if (!interval || !personalTrackingIntervals.includes(interval)) return [];
    const latest = latestDates[type];
    const completed = latest === today;
    const next = latest ? new Date(`${latest}T00:00:00Z`) : null;
    if (next) next.setUTCDate(next.getUTCDate() + interval);
    const nextDueDate = next && Number.isFinite(next.getTime())
      ? next.toISOString().slice(0, 10)
      : today;
    return [{
      id: `personal-${type}`,
      type,
      title,
      subtitle: completed ? "Registrado hoy" : subtitle,
      personal: true,
      required: false,
      completed,
      dueToday: completed || nextDueDate <= today,
      nextDueDate,
    }];
  });
