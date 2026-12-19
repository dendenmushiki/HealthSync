const test = require('node:test');
const assert = require('node:assert/strict');
const { parseOfflineDeviceMetadata } = require('../src/services/offlineDeviceMetadata');

test('identifies Windows and Microsoft Edge from a browser user agent', () => {
  const metadata = parseOfflineDeviceMetadata({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  });

  assert.deepEqual(metadata, {
    deviceBrand: 'Desktop',
    deviceName: 'Windows PC',
    browser: 'Microsoft Edge 131',
    platform: 'Windows',
  });
});

test('uses browser client hints to identify an Android model and browser brand', () => {
  const metadata = parseOfflineDeviceMetadata({
    userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S921B Build/UP1A) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
    browserHint: '"Chromium";v="131", "Google Chrome";v="131"',
    platformHint: '"Android"',
    modelHint: '"SM-S921B"',
  });

  assert.deepEqual(metadata, {
    deviceBrand: 'Samsung',
    deviceName: 'SM-S921B',
    browser: 'Chrome 131',
    platform: 'Android',
  });
});
