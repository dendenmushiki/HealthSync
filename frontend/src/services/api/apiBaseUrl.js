const DEVELOPMENT_API_URL = 'http://localhost:5000/api';
const LOOPBACK_HOSTNAMES = new Set(['localhost', '::1', '0.0.0.0']);

export function resolveApiBaseUrl({
  nodeEnv = process.env.NODE_ENV,
  apiUrl = process.env.REACT_APP_API_URL,
} = {}) {
  const configuredUrl = String(apiUrl || '').trim();
  if (nodeEnv === 'production') {
    if (!configuredUrl) {
      throw new Error('Production requires REACT_APP_API_URL to point to the HTTPS backend.');
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(configuredUrl);
    } catch (error) {
      throw new Error('Production REACT_APP_API_URL must be an absolute HTTPS backend URL.');
    }

    const hostname = parsedUrl.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      parsedUrl.protocol !== 'https:'
      || LOOPBACK_HOSTNAMES.has(hostname)
      || hostname.startsWith('127.')
      || hostname.endsWith('.localhost')
    ) {
      throw new Error('Production REACT_APP_API_URL must use HTTPS and cannot point to localhost.');
    }

    return configuredUrl.replace(/\/+$/, '');
  }

  return configuredUrl ? configuredUrl.replace(/\/+$/, '') : DEVELOPMENT_API_URL;
}

export const API_BASE_URL = resolveApiBaseUrl();
