const firstHeaderValue = (value) => String(value || '').split(',')[0].trim().replace(/^"|"$/g, '');

const getBrowser = (userAgent, clientHint) => {
  const ua = String(userAgent || '');
  const hint = String(clientHint || '');
  const browser = [
    ['Microsoft Edge', /\b(?:Edg|EdgA|EdgiOS)\/([0-9.]+)/i, /Microsoft Edge/i],
    ['Opera', /\bOPR\/([0-9.]+)/i, /Opera/i],
    ['Samsung Internet', /\bSamsungBrowser\/([0-9.]+)/i, /Samsung Internet/i],
    ['Firefox', /\b(?:Firefox|FxiOS)\/([0-9.]+)/i, /Firefox/i],
    ['Chrome', /\b(?:Chrome|CriOS)\/([0-9.]+)/i, /Google Chrome/i],
    ['Safari', /\bVersion\/([0-9.]+).*Safari\//i, /Safari/i],
  ].find(([, userAgentPattern, hintPattern]) => userAgentPattern.test(ua) || hintPattern.test(hint));
  if (!browser) return 'Unknown browser';

  const versionPattern = browser[1];
  const versionMatch = ua.match(versionPattern);
  const version = versionMatch?.[1]?.split('.')[0];
  return version ? `${browser[0]} ${version}` : browser[0];
};

const getPlatform = (userAgent, platformHint) => {
  const hint = firstHeaderValue(platformHint).toLowerCase();
  const ua = String(userAgent || '');
  if (hint.includes('windows') || /Windows NT/i.test(ua)) return 'Windows';
  if (hint.includes('mac') || /Macintosh|Mac OS X/i.test(ua)) return 'macOS';
  if (hint.includes('ios') || /iPhone|iPad|iPod/i.test(ua)) return 'iOS';
  if (hint.includes('android') || /Android/i.test(ua)) return 'Android';
  if (hint.includes('chrome os') || /CrOS/i.test(ua)) return 'ChromeOS';
  if (hint.includes('linux') || /Linux/i.test(ua)) return 'Linux';
  return 'Unknown platform';
};

const getDeviceName = (userAgent, platform, modelHint) => {
  const model = firstHeaderValue(modelHint);
  if (model) return model.slice(0, 128);

  const ua = String(userAgent || '');
  if (platform === 'iOS') return /iPad/i.test(ua) ? 'iPad' : 'iPhone or iPod';
  if (platform === 'Android') {
    const modelMatch = ua.match(/Android[^;)]*;\s*([^;)]+)/i);
    const androidModel = modelMatch?.[1]?.replace(/\s+Build\/.*$/i, '').trim();
    return androidModel || 'Android device';
  }
  if (platform === 'Windows') return 'Windows PC';
  if (platform === 'macOS') return 'Mac';
  if (platform === 'ChromeOS') return 'Chromebook';
  if (platform === 'Linux') return 'Linux PC';
  return 'Unknown device';
};

const getDeviceBrand = (userAgent, platform, deviceName) => {
  const text = `${deviceName || ''} ${userAgent || ''}`.toLowerCase();
  if (platform === 'iOS' || platform === 'macOS' || /iphone|ipad|ipod|macintosh/.test(text)) return 'Apple';
  if (/samsung|\bsm-[a-z0-9]+/.test(text)) return 'Samsung';
  if (/\bpixel\b/.test(text)) return 'Google';
  if (/xiaomi|redmi|poco/.test(text)) return 'Xiaomi';
  if (/huawei|honor/.test(text)) return 'Huawei';
  if (/oneplus/.test(text)) return 'OnePlus';
  if (/motorola|\bmoto\b/.test(text)) return 'Motorola';
  if (platform === 'Windows' || platform === 'macOS' || platform === 'Linux' || platform === 'ChromeOS') return 'Desktop';
  if (platform === 'Android') return 'Android device';
  return 'Unknown brand';
};

const parseOfflineDeviceMetadata = ({ userAgent, browserHint, platformHint, modelHint } = {}) => {
  const platform = getPlatform(userAgent, platformHint);
  const deviceName = getDeviceName(userAgent, platform, modelHint);
  return {
    deviceBrand: getDeviceBrand(userAgent, platform, deviceName),
    deviceName,
    browser: getBrowser(userAgent, browserHint),
    platform,
  };
};

const getRequestOfflineDeviceMetadata = (req) => {
  const userAgent = String(req.get?.('user-agent') || '').slice(0, 512);
  const parsed = parseOfflineDeviceMetadata({
    userAgent,
    browserHint: req.get?.('sec-ch-ua'),
    platformHint: req.get?.('sec-ch-ua-platform'),
    modelHint: req.get?.('sec-ch-ua-model'),
  });
  return {
    ipAddress: String(req.ip || req.socket?.remoteAddress || '').slice(0, 45) || null,
    ...parsed,
  };
};

module.exports = {
  getRequestOfflineDeviceMetadata,
  parseOfflineDeviceMetadata,
};
