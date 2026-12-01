import {
  getLegacyChildPreservedFields,
  getLegacyClinicalPreservedFields,
  legacyChildFormToPayload,
  legacyChildRecordToForm,
  legacyClinicalFormToPayload,
  legacyClinicalRecordToForm,
} from './legacyRecordFormAdapter';

test('maps a legacy clinical record into the current form and updates only supported columns', () => {
  const record = {
    health_record_id: 14,
    record_date: '2024-06-03',
    record_type: 'Clinical',
    chief_complaint: 'Cough',
    history_of_present_illness: 'Three days of cough.',
    allergies: 'Penicillin',
    past_medical_history: 'Asthma',
    family_medical_history: 'Hypertension',
    personal_social_history: 'Non-smoker',
    blood_pressure: '120/80',
    heart_rate: 72,
    past_surgical_history: 'Appendectomy',
    notes: 'Legacy note',
  };
  const form = legacyClinicalRecordToForm(record, { client_type: '', visit_date: '' });

  expect(form).toEqual(expect.objectContaining({
    visit_date: '2024-06-03',
    history_of_present_illness: 'Three days of cough.',
    pmh_allergy: 'Yes',
    pmh_allergy_specify: 'Penicillin',
    pmh_history_of_illness_specify: 'Asthma',
    past_surgical_history: [{ operation: 'Appendectomy', date: '' }],
  }));
  expect(getLegacyClinicalPreservedFields(record)).toContainEqual(['Chief complaint', 'Cough']);

  const payload = legacyClinicalFormToPayload({ ...form, assessment: 'Stable' });
  expect(payload).toEqual(expect.objectContaining({
    record_date: '2024-06-03',
    allergies: 'Penicillin',
    past_medical_history: 'Asthma',
    past_surgical_history: 'Appendectomy',
    assessment: 'Stable',
  }));
  expect(payload).not.toHaveProperty('record_type');
  expect(payload).not.toHaveProperty('chief_complaint');
  expect(payload).not.toHaveProperty('personal_social_history');
});

test('maps legacy child fields while retaining legacy-only history values', () => {
  const record = {
    id: 8,
    record_date: '2023-02-11',
    parent_guardian_name: 'Jamie Lee Cruz',
    family_medical_history: 'DM, BA, thyroid disorder',
    birth_history: 'Normal delivery',
    immunization_history: 'BCG complete',
    past_medical_history: 'No known condition',
  };
  const form = legacyChildRecordToForm(record, {});

  expect(form).toEqual(expect.objectContaining({
    visit_date: '2023-02-11',
    parent_first_name: 'Jamie',
    parent_middle_name: 'Lee',
    parent_last_name: 'Cruz',
    family_medical_history: ['DM', 'BA'],
    birth_and_immunization_history: 'Normal delivery',
  }));
  expect(getLegacyChildPreservedFields(record)).toContainEqual(['Immunization history', 'BCG complete']);

  const payload = legacyChildFormToPayload(form, record);
  expect(payload.parent_guardian_name).toBe('Jamie Lee Cruz');
  expect(payload.family_medical_history).toBeUndefined();
  expect(payload.birth_history).toBe('Normal delivery');
  expect(payload).not.toHaveProperty('immunization_history');

  const changedHistory = legacyChildFormToPayload({ ...form, family_medical_history: ['DM'] }, record);
  expect(changedHistory.family_medical_history).toBe('DM, thyroid disorder');
  expect(getLegacyChildPreservedFields(record)).toContainEqual(['Other family medical history', 'thyroid disorder']);
});
