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
