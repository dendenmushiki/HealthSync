import { toDateInputValue } from '../../utils/dateUtils';

export const LEGACY_CLINICAL_EDITABLE_FIELDS = new Set([
  'visit_date',
  'history_of_present_illness',
  'blood_pressure',
  'heart_rate',
  'respiratory_rate',
  'height_cm',
  'weight_kg',
  'temperature',
  'findings',
  'assessment',
  'plan',
  'pmh_allergy',
  'pmh_allergy_specify',
  'pmh_history_of_illness',
  'pmh_history_of_illness_specify',
  'maintenance_medications',
  'psh_history',
  'past_surgical_history',
  'fmh_allergy',
  'fmh_allergy_specify',
  'fmh_history_of_illness',
  'fmh_history_of_illness_specify',
  'immunization',
  'family_planning_method',
]);

export const LEGACY_CHILD_EDITABLE_FIELDS = new Set([
  'family_serial_number',
  'nhts_number',
  'philhealth_number',
  'philhealth_category',
  'religion',
  'birthplace',
  'birth_weight_kg',
  'school_name',
  'grade_level',
  'parent_first_name',
  'parent_middle_name',
  'parent_last_name',
  'parent_guardian_relationship',
  'visit_date',
  'history_of_present_illness',
  'blood_pressure',
  'pulse_rate',
  'temperature',
  'weight_kg',
  'respiratory_rate',
  'height_cm',
  'findings',
  'assessment',
  'plan',
  'hospitalization_history',
  'medication_allergies',
  'food_allergies',
  'family_medical_history',
  'birth_and_immunization_history',
  'remarks',
]);

const text = (value) => value === null || value === undefined ? '' : String(value);
const toYesNo = (value) => text(value).trim() ? 'Yes' : '';
const normalizeFamilyHistory = (value) => text(value)
  .split(',')
  .map((item) => item.trim().toUpperCase())
  .filter((item) => ['DM', 'BA', 'HPN', 'CA'].includes(item));
const otherFamilyHistory = (value) => text(value)
  .split(',')
  .map((item) => item.trim())
  .filter((item) => item && !['DM', 'BA', 'HPN', 'CA'].includes(item.toUpperCase()));
const parentNameParts = (value) => {
  const [first = '', ...remaining] = text(value).trim().split(/\s+/).filter(Boolean);
  return {
    parent_first_name: first,
    parent_middle_name: remaining.length > 1 ? remaining.slice(0, -1).join(' ') : '',
    parent_last_name: remaining.length ? remaining[remaining.length - 1] : '',
  };
};

export function legacyClinicalRecordToForm(record, defaultForm) {
  const allergy = text(record.allergies);
  const medicalHistory = text(record.past_medical_history);
  const familyHistory = text(record.family_medical_history);
  const surgicalHistory = text(record.past_surgical_history);
  const recognizedClientType = ['New', 'Follow-up', 'Referral'].find(
    (value) => value.toLowerCase() === text(record.record_type).trim().toLowerCase(),
  );
  return {
    ...defaultForm,
    visit_date: toDateInputValue(record.record_date),
    client_type: recognizedClientType || 'New',
    history_of_present_illness: text(record.history_of_present_illness),
    blood_pressure: text(record.blood_pressure),
    heart_rate: text(record.heart_rate),
    respiratory_rate: text(record.respiratory_rate),
    height_cm: text(record.height_cm),
    weight_kg: text(record.weight_kg),
    temperature: text(record.temperature),
    findings: text(record.findings),
    assessment: text(record.assessment),
    plan: text(record.plan),
    pmh_allergy: toYesNo(allergy),
    pmh_allergy_specify: allergy,
    pmh_history_of_illness: toYesNo(medicalHistory),
    pmh_history_of_illness_specify: medicalHistory,
    maintenance_medications: text(record.maintenance_medications),
    psh_history: toYesNo(surgicalHistory),
    past_surgical_history: surgicalHistory ? [{ operation: surgicalHistory, date: '' }] : [],
    fmh_history_of_illness: toYesNo(familyHistory),
    fmh_history_of_illness_specify: familyHistory,
    immunization: text(record.immunization_history),
    family_planning_method: text(record.family_planning_history),
  };
}

export function legacyClinicalFormToPayload(form) {
  const surgicalHistory = form.psh_history === 'No'
    ? ''
    : (form.past_surgical_history || []).map((item) => text(item.operation).trim()).filter(Boolean).join('; ');
  return {
    record_date: form.visit_date || null,
    history_of_present_illness: form.history_of_present_illness || null,
    blood_pressure: form.blood_pressure || null,
    heart_rate: form.heart_rate || null,
    respiratory_rate: form.respiratory_rate || null,
    height_cm: form.height_cm === '' ? null : form.height_cm,
    weight_kg: form.weight_kg === '' ? null : form.weight_kg,
    temperature: form.temperature === '' ? null : form.temperature,
    findings: form.findings || null,
    assessment: form.assessment || null,
    plan: form.plan || null,
    allergies: form.pmh_allergy === 'No' ? null : form.pmh_allergy_specify || null,
    past_medical_history: form.pmh_history_of_illness === 'No' ? null : form.pmh_history_of_illness_specify || null,
    maintenance_medications: form.maintenance_medications || null,
    past_surgical_history: surgicalHistory || null,
    family_medical_history: form.fmh_history_of_illness === 'No' ? null : form.fmh_history_of_illness_specify || null,
    immunization_history: form.immunization || null,
    family_planning_history: form.family_planning_method || null,
  };
}

export function legacyChildRecordToForm(record, defaultForm) {
  const parentName = parentNameParts(record.parent_guardian_name);
  return {
    ...defaultForm,
    family_serial_number: text(record.family_serial_number),
    nhts_number: text(record.nhts_number),
    philhealth_number: text(record.philhealth_number),
    philhealth_category: text(record.philhealth_category),
    religion: text(record.religion),
    birthplace: text(record.birthplace),
    birth_weight_kg: text(record.birth_weight_kg),
    school_name: text(record.school_name),
    grade_level: text(record.grade_level),
    ...parentName,
    parent_guardian_relationship: text(record.parent_guardian_relationship),
    visit_date: toDateInputValue(record.record_date),
    history_of_present_illness: text(record.history_of_present_illness),
    blood_pressure: text(record.blood_pressure),
    pulse_rate: text(record.heart_rate),
    temperature: text(record.temperature),
    weight_kg: text(record.weight_kg),
    respiratory_rate: text(record.respiratory_rate),
    height_cm: text(record.height_cm),
    findings: text(record.findings),
    assessment: text(record.assessment),
    plan: text(record.plan),
    hospitalization_history: text(record.hospitalization_history),
    medication_allergies: text(record.medication_allergies),
    food_allergies: text(record.food_allergies),
    family_medical_history: normalizeFamilyHistory(record.family_medical_history),
    birth_and_immunization_history: text(record.birth_history),
    remarks: text(record.remarks),
  };
}

export function legacyChildFormToPayload(form, originalRecord) {
  const payload = {
    family_serial_number: form.family_serial_number || null,
    nhts_number: form.nhts_number || null,
    philhealth_number: form.philhealth_number || null,
    philhealth_category: form.philhealth_category || null,
    religion: form.religion || null,
    birthplace: form.birthplace || null,
    birth_weight_kg: form.birth_weight_kg === '' ? null : form.birth_weight_kg,
    school_name: form.school_name || null,
    grade_level: form.grade_level || null,
    parent_guardian_name: [form.parent_first_name, form.parent_middle_name, form.parent_last_name]
      .map((part) => text(part).trim()).filter(Boolean).join(' ') || null,
    parent_guardian_relationship: form.parent_guardian_relationship || null,
    record_date: form.visit_date || null,
    history_of_present_illness: form.history_of_present_illness || null,
    blood_pressure: form.blood_pressure || null,
    heart_rate: form.pulse_rate || null,
    temperature: form.temperature === '' ? null : form.temperature,
    weight_kg: form.weight_kg === '' ? null : form.weight_kg,
    respiratory_rate: form.respiratory_rate || null,
    height_cm: form.height_cm === '' ? null : form.height_cm,
    findings: form.findings || null,
    assessment: form.assessment || null,
    plan: form.plan || null,
    hospitalization_history: form.hospitalization_history || null,
    medication_allergies: form.medication_allergies || null,
    food_allergies: form.food_allergies || null,
    birth_history: form.birth_and_immunization_history || null,
    remarks: form.remarks || null,
  };
  const initialFamilyHistory = normalizeFamilyHistory(originalRecord.family_medical_history);
  if (JSON.stringify(form.family_medical_history || []) !== JSON.stringify(initialFamilyHistory)) {
    payload.family_medical_history = [
      ...(form.family_medical_history || []),
      ...otherFamilyHistory(originalRecord.family_medical_history),
    ].join(', ') || null;
  }
  return payload;
}

export function getLegacyChildPreservedFields(record) {
  return [
    ['Past medical history', record.past_medical_history],
    ['Immunization history', record.immunization_history],
    ['Other family medical history', otherFamilyHistory(record.family_medical_history).join(', ')],
  ].filter(([, value]) => text(value).trim());
}

export function getLegacyClinicalPreservedFields(record) {
  return [
    ['Chief complaint', record.chief_complaint],
    ['Personal / social history', record.personal_social_history],
    ['Menstrual history', record.menstrual_history],
    ['Pregnancy history', record.pregnancy_history],
    ['Medical history', record.medical_history],
    ['Notes', record.notes],
    ['Remarks', record.remarks],
  ].filter(([, value]) => text(value).trim());
}
