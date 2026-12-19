import { resolveApiBaseUrl } from './apiBaseUrl';

test('production requires an explicit HTTPS backend URL', () => {
  expect(resolveApiBaseUrl({
    nodeEnv: 'production',
    apiUrl: 'https://healthsync-backend.onrender.com/api/',
  })).toBe('https://healthsync-backend.onrender.com/api');

  expect(() => resolveApiBaseUrl({ nodeEnv: 'production', apiUrl: '' }))
    .toThrow(/REACT_APP_API_URL/);
  expect(() => resolveApiBaseUrl({
    nodeEnv: 'production',
    apiUrl: 'http://healthsync-backend.onrender.com/api',
  })).toThrow(/HTTPS/);
  expect(() => resolveApiBaseUrl({
    nodeEnv: 'production',
    apiUrl: 'https://localhost:5000/api',
  })).toThrow(/localhost/);
});

test('development keeps the localhost HTTP API default', () => {
  expect(resolveApiBaseUrl({ nodeEnv: 'development', apiUrl: '' }))
    .toBe('http://localhost:5000/api');
  expect(resolveApiBaseUrl({
    nodeEnv: 'development',
    apiUrl: 'http://localhost:5000/api/',
  })).toBe('http://localhost:5000/api');
});
