const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const dashboardSummaryCache = require('../src/services/dashboardSummaryCache');

const originalLoad = Module._load;
const controllerPath = require.resolve('../src/controllers/dashboardController');

test('dashboard uses matching nutrition eligibility cohorts and latest-status risk counts', async () => {
  const queries = [];
  const residentAudit = {
    total: 4,
    male: 2,
    female: 2,
    unspecified: 0,
    no_sitio: 0,
    under5: 1,
    age5_19: 2,
    adolescent_bmi_eligible: 2,
    adult_bmi_eligible: 1,
    age20_59: 1,
    age60_plus: 1,
    unregistered_seniors: 0,
    fourps: 0,
    pregnant: 0,
    lactating: 0,
    pwd: 0,
    active: 4,
    inactive: 0,
    transferred: 0,
    deceased: 0,
    added_current_month: 0,
    added_previous_month: 0,
  };
  const nutritionRows = [
    {
      record_group: 'child',
      resident_id: 11,
      assessment_date: '2025-01-10',
      record_id: 101,
      created_at: '2025-01-10 08:00:00',
      wfa_status: 'Underweight',
      hfa_status: null,
      wflh_status: null,
    },
    {
      record_group: 'adult',
      resident_id: 11,
      assessment_date: '2026-11-10',
      record_id: 201,
      created_at: '2026-11-10 09:00:00',
      status: 'Normal',
    },
    {
      record_group: 'adolescent',
      resident_id: 12,
      assessment_date: '2026-11-14',
      record_id: 301,
      created_at: '2026-11-14 09:00:00',
      status: 'Severe Thinness',
    },
  ];
  const pool = {
    async query(sql, params = []) {
      queries.push({ sql, params });
      if (sql.includes('AS adolescent_bmi_eligible')) return [[residentAudit]];
      if (sql.includes('SELECT CASE')) return [[]];
      if (sql.includes('COUNT(DISTINCT scr.resident_id) AS registered')) return [[{ registered: 1 }]];
      if (sql.includes('FROM senior_citizen_records') && sql.includes('emergency_contact_number')) return [[{ count: 0 }]];
      if (sql.includes('GROUP BY month, record_type')) return [[]];
      if (sql.includes('SELECT sitio, COUNT(*) AS count FROM residents')) return [[]];
      if (sql.includes('SELECT ota.wfa_status')) return [[]];
      if (sql.includes('SELECT COUNT(*) AS count FROM residents') && sql.includes('TIMESTAMPDIFF(MONTH,birthdate,?)')) return [[{ count: 1 }]];
      if (sql.includes('COUNT(DISTINCT ot.resident_id) AS count')) return [[{ count: 1 }]];
      if (sql.includes('SELECT bmi_category AS category')) return [[]];
      if (sql.includes('SELECT bmi_for_age_category AS category')) return [[]];
      if (sql.includes('SELECT COUNT(*) FROM operation_timbang_assessments')) {
        return [[{ child: 3, adolescent: 4, adult: 5 }]];
      }
      if (sql.includes("SELECT 'child' AS record_group")) return [nutritionRows];
      if (sql.includes('GROUP BY month, category')) return [[]];
      if (sql.includes('COUNT(DISTINCT ot.timbang_id) AS count')) return [[]];
      if (sql.includes('SELECT resident_id, first_name')) return [[]];
      if (sql.includes('WHERE contact_no IS NULL')) return [[{ count: 0 }]];
      if (sql.includes('SELECT * FROM (')) return [[]];
      throw new Error(`Unexpected dashboard query: ${sql}`);
    },
  };
  const cache = {
    get: () => null,
    set: () => {},
  };

  Module._load = function load(request, parent, isMain) {
    if (parent?.filename?.endsWith('\\controllers\\dashboardController.js')) {
      if (request === '../config/database') return pool;
      if (request === '../services/logger') return { error: () => {} };
      if (request === '../services/manilaDateService') return { getManilaToday: () => '2026-11-22' };
      if (request === '../services/dashboardSummaryCache') return cache;
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  delete require.cache[controllerPath];
  let getSummary;
  try {
    ({ getSummary } = require(controllerPath));
  } finally {
    Module._load = originalLoad;
  }
  dashboardSummaryCache.clear();
  const response = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };

  await getSummary({ query: { range: 'this_month' } }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.data.nutrition.eligible.adolescent, 2);
  assert.equal(response.body.data.nutrition.eligible.adult, 1);
  assert.deepEqual(response.body.data.nutrition.assessed, { child: 3, adolescent: 4, adult: 5 });
  assert.equal(response.body.data.kpis.nutritionCases, 1);
  assert.match(response.body.data.attention[0].description, /Latest nutritional assessment/);

  const residentQuery = queries.find(({ sql }) => sql.includes('AS adolescent_bmi_eligible'));
  assert.deepEqual(residentQuery.params.slice(2, 7), ['2026-11-22', 61, 228, '2026-11-22', 229]);

  const weighedQuery = queries.find(({ sql }) => sql.includes('COUNT(DISTINCT ot.resident_id) AS count'));
  assert.deepEqual(weighedQuery.params, ['2026-01-01', '2026-11-22', '2026-11-22']);
  assert.equal((weighedQuery.sql.match(/TIMESTAMPDIFF\(MONTH,r\.birthdate,.*?\) BETWEEN 0 AND 59/g) || []).length, 2);
});
