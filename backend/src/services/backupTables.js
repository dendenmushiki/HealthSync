const BACKUP_SCHEMA_VERSION = 1;

const BACKUP_TABLES = [
  {
    name: 'users',
    primaryKey: 'user_id',
    area: 'accounts',
    columns: [
      'user_id', 'full_name', 'username', 'password', 'role', 'created_at',
      'is_active', 'profile_photo', 'token_version', 'must_change_password',
      'password_changed_at', 'temp_password_expires_at', 'created_by',
      'updated_at', 'contact_number', 'email',
    ],
  },
  {
    name: 'user_preferences',
    primaryKey: 'user_id',
    area: 'accounts',
    columns: ['user_id', 'preferences', 'updated_at'],
  },
  {
    name: 'residents',
    primaryKey: 'resident_id',
    area: 'residents',
    columns: [
      'resident_id', 'first_name', 'last_name', 'middle_name', 'birthdate',
      'sex', 'created_at', 'suffix', 'household_no', 'address', 'contact_no',
      'philhealth_id_no', 'is_4ps', 'category_flags', 'legacy_purok',
      'created_by', 'civil_status', 'occupation', 'resident_status', 'pregnant',
      'lactating', 'sitio', 'profile_photo', 'region_code', 'province_code',
      'city_municipality_code', 'barangay_code',
    ],
  },
  {
    name: 'health_records',
    primaryKey: 'health_record_id',
    area: 'healthRecords',
    columns: [
      'health_record_id', 'resident_id', 'record_date', 'record_type',
      'medical_history', 'notes', 'recorded_by', 'created_at',
      'chief_complaint', 'history_of_present_illness', 'past_medical_history',
      'allergies', 'family_medical_history', 'personal_social_history',
      'blood_pressure', 'heart_rate', 'respiratory_rate', 'temperature',
      'weight_kg', 'height_cm', 'findings', 'assessment', 'plan',
      'maintenance_medications', 'past_surgical_history', 'immunization_history',
      'family_planning_history', 'menstrual_history', 'pregnancy_history',
      'remarks', 'updated_at',
    ],
  },
  {
    name: 'patient_clinical_records',
    primaryKey: 'id',
    area: 'healthRecords',
    columns: ['id', 'resident_id', 'record_data', 'recorded_by', 'created_at', 'updated_at'],
  },
  {
    name: 'child_health_records',
    primaryKey: 'id',
    area: 'healthRecords',
    columns: [
      'id', 'resident_id', 'family_serial_number', 'nhts_number',
      'philhealth_number', 'philhealth_category', 'religion', 'birthplace',
      'birth_weight_kg', 'school_name', 'grade_level', 'parent_guardian_name',
      'parent_guardian_relationship', 'record_date', 'history_of_present_illness',
      'past_medical_history', 'hospitalization_history', 'medication_allergies',
      'food_allergies', 'family_medical_history', 'birth_history',
      'immunization_history', 'blood_pressure', 'heart_rate', 'respiratory_rate',
      'temperature', 'weight_kg', 'height_cm', 'findings', 'assessment', 'plan',
      'remarks', 'recorded_by', 'created_at', 'updated_at',
    ],
  },
  {
    name: 'child_records',
    primaryKey: 'id',
    area: 'healthRecords',
    columns: ['id', 'resident_id', 'record_data', 'recorded_by', 'created_at', 'updated_at'],
  },
  {
    name: 'health_form_records',
    primaryKey: 'id',
    area: 'healthRecords',
    columns: ['id', 'resident_id', 'form_type', 'visit_date', 'form_data', 'status', 'recorded_by', 'created_at', 'updated_at'],
  },
  {
    name: 'maternal_records',
    primaryKey: 'id',
    area: 'healthRecords',
    columns: ['id', 'resident_id', 'record_data', 'edc', 'recorded_by', 'created_at', 'updated_at'],
  },
  {
    name: 'immunization_records',
    primaryKey: 'id',
    area: 'healthRecords',
    columns: ['id', 'resident_id', 'record_data', 'recorded_by', 'created_at', 'updated_at'],
  },
  {
    name: 'adolescent_bmi_records',
    primaryKey: 'record_id',
    area: 'nutrition',
    columns: [
      'record_id', 'resident_id', 'record_date', 'recorded_by', 'age_years',
      'age_months', 'height_cm', 'weight_kg', 'bmi', 'bmi_for_age_zscore',
      'bmi_for_age_category', 'created_at',
    ],
  },
  {
    name: 'adult_bmi_records',
    primaryKey: 'bmi_id',
    area: 'nutrition',
    columns: [
      'bmi_id', 'resident_id', 'weight_kg', 'height_cm', 'bmi', 'bmi_category',
      'date_recorded', 'recorded_by', 'created_at',
    ],
  },
  {
    name: 'operation_timbang',
    primaryKey: 'timbang_id',
    area: 'nutrition',
    columns: [
      'timbang_id', 'resident_id', 'weight_kg', 'measurement_cm',
      'measurement_type', 'date_recorded', 'recorded_by', 'created_at',
    ],
  },
  {
    name: 'operation_timbang_assessments',
    primaryKey: 'assessment_id',
    area: 'nutrition',
    columns: [
      'assessment_id', 'timbang_id', 'age_in_months', 'wfa_zscore',
      'wfa_status', 'hfa_zscore', 'hfa_status', 'wflh_zscore', 'wflh_status',
      'assessed_at',
    ],
  },
  {
    name: 'senior_citizen_records',
    primaryKey: 'senior_id',
    area: 'seniorCitizens',
    columns: [
      'senior_id', 'resident_id', 'senior_citizen_id', 'contact_number',
      'emergency_contact_name', 'emergency_contact_number', 'health_conditions',
      'date_registered', 'recorded_by', 'created_at',
    ],
  },
  {
    name: 'report_remarks',
    primaryKey: 'id',
    area: 'reports',
    columns: ['id', 'report_period', 'indicator_key', 'remark', 'updated_by', 'updated_at'],
  },
  {
    name: 'audit_logs',
    primaryKey: 'audit_id',
    area: 'auditLogs',
    columns: [
      'audit_id', 'user_id', 'action', 'module', 'description', 'table_name',
      'record_id', 'old_data', 'new_data', 'ip_address', 'user_agent', 'status',
      'created_at', 'actor_id', 'target_type', 'target_id', 'target_label',
      'result', 'severity', 'metadata',
    ],
  },
  {
    name: 'sync_idempotency',
    primaryKey: 'id',
    area: 'sync',
    columns: [
      'id', 'idempotency_key', 'module_name', 'table_name', 'operation',
      'server_record_id', 'response', 'status', 'created_at', 'request_hash',
    ],
  },
  {
    name: 'who_bmi_for_age_ref',
    primaryKey: 'id',
    area: 'reference',
    columns: ['id', 'sex', 'age_months', 'bmi', 'zscore'],
  },
];

const BACKUP_TABLE_BY_NAME = new Map(BACKUP_TABLES.map((table) => [table.name, table]));

module.exports = { BACKUP_SCHEMA_VERSION, BACKUP_TABLES, BACKUP_TABLE_BY_NAME };
