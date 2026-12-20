const test = require('node:test');
const assert = require('node:assert/strict');
const { buildNutritionAlert } = require('../src/controllers/residentSummaryController');

test('profile alerts include overweight, obesity, and thinness risk statuses', () => {
  for (const status of ['Overweight', 'Obese', 'Thinness']) {
    assert.equal(buildNutritionAlert(status)?.type, 'warning');
  }
});

test('severe nutrition statuses produce danger alerts, including severe thinness', () => {
  assert.equal(buildNutritionAlert('Severe Thinness')?.type, 'danger');
});

test('profile does not alert for normal or non-risk nutrition statuses', () => {
  assert.equal(buildNutritionAlert('Normal'), null);
  assert.equal(buildNutritionAlert('Tall'), null);
});

test('Operation Timbang indicators produce an alert when any indicator is a risk', () => {
  const alert = buildNutritionAlert('Normal, Overweight, Normal');
  assert.equal(alert?.type, 'warning');
  assert.match(alert?.description || '', /Normal, Overweight, Normal/);
});
