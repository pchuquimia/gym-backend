const DECIMAL = /^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/;

export const hasTrainingValue = (value) =>
  value != null && (typeof value !== "string" || value.trim() !== "");

export const parseTrainingNumber = (value) => {
  if (typeof value === "string" && DECIMAL.test(value.trim())) {
    value = Number(value.trim().replace(",", "."));
  }
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;
};

export const getEntryWeight = (entry = {}) =>
  entry.weightKg ?? entry.kg ?? entry.weight;

export const getEntryReps = (entry = {}) => entry.reps ?? entry.repetitions;

export const getTrainingSetEntries = (set = {}) =>
  Array.isArray(set.entries) && set.entries.length ? set.entries : [set];

export const isEntryMarkedDone = (entry, set) =>
  (entry.done ?? set.done) === true;

export const hasAllTrainingSetEntries = (set, exerciseType) => {
  const expected = { biserie: 2, triserie: 3 }[set.seriesType || exerciseType] || 1;
  return getTrainingSetEntries(set).length >= expected;
};

export const getTrainingEntryIssue = (
  entry,
  { requiresWeight = true, completed = false, wholeReps = false } = {},
) => {
  const weight = getEntryWeight(entry);
  const reps = getEntryReps(entry);
  if (hasTrainingValue(weight) && parseTrainingNumber(weight) === null) {
    return "invalid_weight";
  }
  if (hasTrainingValue(reps) && !(parseTrainingNumber(reps) > 0)) {
    return "invalid_reps";
  }
  if (wholeReps && hasTrainingValue(reps) && !Number.isInteger(parseTrainingNumber(reps))) {
    return "fractional_reps";
  }
  if (completed && requiresWeight && !hasTrainingValue(weight))
    return "missing_weight";
  if (completed && !hasTrainingValue(reps)) return "missing_reps";
  return null;
};

export const isTrainingSetComplete = (set = {}, requiresWeight = true, exerciseType) =>
  hasAllTrainingSetEntries(set, exerciseType) &&
  getTrainingSetEntries(set).every(
    (entry) =>
      (entry.done ?? set.done) !== false &&
      !getTrainingEntryIssue(entry, { requiresWeight, completed: true }),
  );

export const hasRecordedTrainingSet = (set = {}) =>
  getTrainingSetEntries(set).some(
    (entry) =>
      parseTrainingNumber(getEntryWeight(entry)) !== null ||
      parseTrainingNumber(getEntryReps(entry)) > 0,
  );
