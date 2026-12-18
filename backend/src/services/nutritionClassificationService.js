const CANONICAL_STATUSES = new Map([
  ['normal', 'Normal'],
  ['overweight', 'Overweight'],
  ['obese', 'Obese'],
  ['obesity', 'Obese'],
  ['underweight', 'Underweight'],
  ['severely underweight', 'Severely underweight'],
  ['moderately underweight', 'Moderately underweight'],
  ['severely wasted/sam', 'Severely wasted/SAM'],
  ['severely wasted', 'Severely wasted/SAM'],
  ['moderately wasted/mam', 'Moderately wasted/MAM'],
  ['moderately wasted', 'Moderately wasted/MAM'],
  ['wasted', 'Wasted'],
  ['severely stunted', 'Severely stunted'],
  ['moderately stunted', 'Moderately stunted'],
  ['stunted', 'Stunted'],
  ['tall', 'Tall'],
  ['severe thinness', 'Severe Thinness'],
  ['thinness', 'Thinness']
]);

const SEVERITY = new Map([
  ['severely underweight', 7],
  ['severely wasted/sam', 7],
  ['severely stunted', 7],
  ['moderately underweight', 6],
  ['moderately wasted/mam', 6],
  ['moderately stunted', 6],
  ['underweight', 5],
  ['wasted', 5],
  ['stunted', 5],
  ['severe thinness', 5],
  ['thinness', 4],
  ['overweight', 3],
  ['obese', 3],
  ['tall', 1],
  ['normal', 0]
]);

function normalizeNutritionStatus(status) {
  const text = String(status || '').trim();
  if (!text) return null;
  return CANONICAL_STATUSES.get(text.toLowerCase()) || text;
}

function getSeverity(status) {
  const normalized = normalizeNutritionStatus(status);
  return normalized ? (SEVERITY.get(normalized.toLowerCase()) ?? 1) : -1;
}

function classifyOperationTimbang(row = {}) {
  const indicators = [
    ['WAZ', row.wfa_status],
    ['HAZ', row.hfa_status],
    ['WHZ', row.wflh_status]
  ].map(([code, value]) => ({ code, status: normalizeNutritionStatus(value) }));
  const classified = indicators
    .map((indicator, index) => ({ ...indicator, index, severity: getSeverity(indicator.status) }))
    .filter((indicator) => indicator.status)
    .sort((a, b) => b.severity - a.severity || a.index - b.index);
  return { status: classified[0]?.status || null, indicators };
}

function escapeSql(value) {
  return value.replace(/'/g, "''");
}

function normalizedStatusSql(expression) {
  const cases = [...CANONICAL_STATUSES.entries()]
    .map(([source, target]) => `WHEN '${escapeSql(source)}' THEN '${escapeSql(target)}'`)
    .join('\n      ');
  return `CASE LOWER(TRIM(${expression}))
      ${cases}
      ELSE NULLIF(TRIM(${expression}), '')
    END`;
}

function statusSeveritySql(expression) {
  const grouped = new Map();
  SEVERITY.forEach((severity, status) => {
    const sources = [...CANONICAL_STATUSES.entries()]
      .filter(([, canonical]) => canonical.toLowerCase() === status)
      .map(([source]) => `'${escapeSql(source)}'`);
    sources.push(`'${escapeSql(status)}'`);
    grouped.set(severity, [...new Set([...(grouped.get(severity) || []), ...sources])]);
  });
  const cases = [...grouped.entries()]
    .sort(([a], [b]) => b - a)
    .map(([severity, statuses]) => `WHEN LOWER(TRIM(${expression})) IN (${statuses.join(', ')}) THEN ${severity}`)
    .join('\n      ');
  return `CASE
      WHEN NULLIF(TRIM(${expression}), '') IS NULL THEN -1
      ${cases}
      ELSE 1
    END`;
}

function operationTimbangStatusSql(alias = 'ota') {
  const fields = ['wfa_status', 'hfa_status', 'wflh_status'].map((field) => `${alias}.${field}`);
  const normalized = fields.map(normalizedStatusSql);
  const severity = fields.map(statusSeveritySql);
  return `(CASE
    WHEN ${normalized[0]} IS NOT NULL AND ${severity[0]} >= ${severity[1]} AND ${severity[0]} >= ${severity[2]} THEN ${normalized[0]}
    WHEN ${normalized[1]} IS NOT NULL AND ${severity[1]} >= ${severity[2]} THEN ${normalized[1]}
    ELSE ${normalized[2]}
  END)`;
}

function latestNutritionStatusSql(residentAlias = 'r') {
  const rankedStatus = (date, createdAt, recordId, sourceRank, status) => `CONVERT(CONCAT(
      DATE_FORMAT(${date}, '%Y%m%d'),
      COALESCE(DATE_FORMAT(${createdAt}, '%Y%m%d%H%i%s%f'), '00000000000000000000'),
      LPAD(CAST(${recordId} AS CHAR), 20, '0'),
      '${sourceRank}|',
      COALESCE(${status}, '')
    ) USING utf8mb4) COLLATE utf8mb4_bin`;
  return `NULLIF(SUBSTRING_INDEX((
    (SELECT ${rankedStatus('ot.date_recorded', 'ot.created_at', 'ot.timbang_id', 1, operationTimbangStatusSql('ota'))} AS ranked_status
      FROM operation_timbang ot
      LEFT JOIN operation_timbang_assessments ota ON ota.timbang_id = ot.timbang_id
      WHERE ot.resident_id = ${residentAlias}.resident_id AND ot.date_recorded IS NOT NULL
      ORDER BY ot.date_recorded DESC, ot.created_at DESC, ot.timbang_id DESC
      LIMIT 1)
    UNION ALL
    (SELECT ${rankedStatus('abr.record_date', 'abr.created_at', 'abr.record_id', 2, normalizedStatusSql('abr.bmi_for_age_category'))} AS ranked_status
      FROM adolescent_bmi_records abr
      WHERE abr.resident_id = ${residentAlias}.resident_id AND abr.record_date IS NOT NULL
      ORDER BY abr.record_date DESC, abr.created_at DESC, abr.record_id DESC
      LIMIT 1)
    UNION ALL
    (SELECT ${rankedStatus('adult.date_recorded', 'adult.created_at', 'adult.bmi_id', 3, normalizedStatusSql('adult.bmi_category'))} AS ranked_status
      FROM adult_bmi_records adult
      WHERE adult.resident_id = ${residentAlias}.resident_id AND adult.date_recorded IS NOT NULL
      ORDER BY adult.date_recorded DESC, adult.created_at DESC, adult.bmi_id DESC
      LIMIT 1)
    ORDER BY ranked_status DESC
    LIMIT 1), '|', -1), '')`;
}

const NUTRITION_RISK_STATUSES = new Set([
  'underweight',
  'severely underweight',
  'moderately underweight',
  'wasted',
  'severely wasted/sam',
  'moderately wasted/mam',
  'stunted',
  'moderately stunted',
  'severely stunted',
  'thinness',
  'severe thinness',
  'overweight',
  'obese'
]);

function isNutritionRiskStatus(status) {
  const normalized = normalizeNutritionStatus(status);
  return Boolean(normalized && NUTRITION_RISK_STATUSES.has(normalized.toLowerCase()));
}

function selectLatestNutritionAssessments(rows) {
  const latestByResident = new Map();

  (rows || []).forEach((row) => {
    const residentId = row.resident_id === undefined || row.resident_id === null
      ? null
      : String(row.resident_id);
    const assessmentDate = row.assessment_date instanceof Date
      ? row.assessment_date.toISOString().slice(0, 10)
      : String(row.assessment_date || '').slice(0, 10);
    if (!residentId || !assessmentDate) return;

    const createdAt = row.created_at instanceof Date
      ? row.created_at.toISOString()
      : String(row.created_at || '');
    const recordId = Number(row.record_id || 0);
    const sourceRank = row.record_group === 'adult' ? 3 : row.record_group === 'adolescent' ? 2 : 1;
    const candidate = { ...row, resident_id: residentId, assessmentDate, createdAt, recordId, sourceRank };
    const current = latestByResident.get(residentId);
    if (!current) {
      latestByResident.set(residentId, candidate);
      return;
    }

    if (assessmentDate !== current.assessmentDate) {
      if (assessmentDate > current.assessmentDate) latestByResident.set(residentId, candidate);
      return;
    }
    if (createdAt !== current.createdAt) {
      if (createdAt > current.createdAt) latestByResident.set(residentId, candidate);
      return;
    }
    if (recordId !== current.recordId) {
      if (recordId > current.recordId) latestByResident.set(residentId, candidate);
      return;
    }
    if (sourceRank > current.sourceRank) latestByResident.set(residentId, candidate);
  });

  return [...latestByResident.values()];
}

module.exports = {
  classifyOperationTimbang,
  isNutritionRiskStatus,
  latestNutritionStatusSql,
  normalizeNutritionStatus,
  operationTimbangStatusSql,
  selectLatestNutritionAssessments
};
