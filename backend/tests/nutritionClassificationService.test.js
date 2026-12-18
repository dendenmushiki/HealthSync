const test = require('node:test');
const assert = require('node:assert/strict');
const {
  classifyOperationTimbang,
  isNutritionRiskStatus,
  latestNutritionStatusSql,
  normalizeNutritionStatus,
  selectLatestNutritionAssessments
} = require('../src/services/nutritionClassificationService');

test('Operation Timbang status uses the most severe available indicator', () => {
  const result = classifyOperationTimbang({
    wfa_status: 'normal',
    hfa_status: 'Moderately stunted',
    wflh_status: 'Normal'
  });

  assert.equal(result.status, 'Moderately stunted');
  assert.deepEqual(result.indicators.map(({ status }) => status), ['Normal', 'Moderately stunted', 'Normal']);
});

test('missing Operation Timbang indicators are not classified as Normal', () => {
  assert.equal(classifyOperationTimbang({}).status, null);
});

test('status aliases are canonicalized consistently', () => {
  assert.equal(normalizeNutritionStatus('  OBESITY  '), 'Obese');
  assert.equal(normalizeNutritionStatus('normal'), 'Normal');
  assert.equal(normalizeNutritionStatus(''), null);
});

test('resident latest-status SQL uses the same worst-indicator selection', () => {
  const sql = latestNutritionStatusSql();

  assert.match(sql, /wfa_status/);
  assert.match(sql, /hfa_status/);
  assert.match(sql, /wflh_status/);
  assert.match(sql, /FROM adolescent_bmi_records abr/);
  assert.match(sql, /FROM adult_bmi_records adult/);
  assert.match(sql, /ORDER BY ranked_status DESC/);
  assert.match(sql, /abr\.created_at DESC, abr\.record_id DESC/);
  assert.match(sql, /adult\.created_at DESC, adult\.bmi_id DESC/);
  assert.match(sql, /ot\.created_at DESC, ot\.timbang_id DESC/);
  assert.equal((sql.match(/COLLATE utf8mb4_bin/g) || []).length, 3);
  assert.doesNotMatch(sql, /TIMESTAMPDIFF\(YEAR/);
});

test('nutrition risk reflects the latest assessment status rather than historical risk', () => {
  const [latest] = selectLatestNutritionAssessments([
    {
      record_group: 'child',
      resident_id: 1,
      assessment_date: '2025-01-10',
      record_id: 10,
      created_at: '2025-01-10 08:00:00',
      wfa_status: 'Underweight',
      hfa_status: null,
      wflh_status: null
    },
    {
      record_group: 'adult',
      resident_id: 1,
      assessment_date: '2025-03-10',
      record_id: 20,
      created_at: '2025-03-10 09:00:00',
      status: 'Normal'
    }
  ]);

  assert.equal(isNutritionRiskStatus(latest.status), false);
  assert.equal(isNutritionRiskStatus('Severe Thinness'), true);
  assert.equal(isNutritionRiskStatus('Normal'), false);
});

test('latest nutritional assessment is selected once per resident across all assessment types', () => {
  const latest = selectLatestNutritionAssessments([
    { record_group: 'child', resident_id: 1, assessment_date: '2025-01-10', record_id: 10, created_at: '2025-01-10 08:00:00' },
    { record_group: 'adult', resident_id: 1, assessment_date: '2025-03-10', record_id: 20, created_at: '2025-03-10 09:00:00' },
    { record_group: 'adolescent', resident_id: 1, assessment_date: '2025-02-10', record_id: 30, created_at: '2025-02-10 09:00:00' },
    { record_group: 'child', resident_id: 2, assessment_date: '2025-04-10', record_id: 40, created_at: '2025-04-10 09:00:00' },
    { record_group: 'adolescent', resident_id: 2, assessment_date: '2025-04-10', record_id: 41, created_at: '2025-04-10 10:00:00' },
    { record_group: 'adult', resident_id: 3, assessment_date: null, record_id: 50, created_at: '2025-01-01 09:00:00' }
  ]);

  assert.equal(latest.length, 2);
  assert.deepEqual(
    latest.map((row) => [row.resident_id, row.record_group, row.assessmentDate]),
    [['1', 'adult', '2025-03-10'], ['2', 'adolescent', '2025-04-10']]
  );
});
