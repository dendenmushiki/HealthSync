import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import NutritionRecordsPage from './NutritionRecordsPage';
import { listNutritionRecords } from '../../services/api/nutritionRecordsService';

jest.mock('../../services/api/nutritionRecordsService', () => ({
  listNutritionRecords: jest.fn(),
  getNutritionRecord: jest.fn(),
  exportNutritionRecords: jest.fn(),
}));

beforeEach(() => {
  listNutritionRecords.mockReset().mockResolvedValue({
    success: true,
    data: { items: [], total: 0, counts: { total: 0, type: {} } },
  });
});

test('shows the nutrition record filters and list without KPI cards', async () => {
  render(
    <MemoryRouter>
      <NutritionRecordsPage />
    </MemoryRouter>,
  );

  expect(await screen.findByRole('heading', { name: 'Nutritional Monitoring' })).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Nutrition record statistics' })).not.toBeInTheDocument();
  expect(screen.queryByText('Needs Follow-up')).not.toBeInTheDocument();
  expect(screen.getByRole('tab', { name: /All/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Date range/ })).toBeInTheDocument();
});

test('does not show Not synced when an offline-created record is already synchronized', async () => {
  listNutritionRecords.mockResolvedValue({
    success: true,
    data: {
      items: [
        {
          id: 1, record_type: 'Operation Timbang', record_date: '2026-12-18',
          first_name: 'Kim', last_name: 'Avelino', resident_id: 7,
          offline: true, sync_status: 'SYNCED', status: 'Normal',
        },
        {
          id: 2, record_type: 'Operation Timbang', record_date: '2026-12-19',
          first_name: 'Kim', last_name: 'Avelino', resident_id: 7,
          offline: true, sync_status: 'PENDING', status: 'Normal',
        },
      ],
      total: 2,
      counts: { total: 2, type: {} },
    },
  });

  render(
    <MemoryRouter>
      <NutritionRecordsPage />
    </MemoryRouter>,
  );

  expect(await screen.findAllByText('Not synced')).toHaveLength(1);
});
