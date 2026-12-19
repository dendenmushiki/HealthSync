function configureTrustProxy(app, env = process.env) {
  const explicitlyTrusted = ['1', 'true'].includes(
    String(env.TRUST_PROXY || '').trim().toLowerCase()
  );
  if (String(env.NODE_ENV || '').toLowerCase() === 'production' || explicitlyTrusted) {
    app.set('trust proxy', 1);
  }
}

module.exports = configureTrustProxy;
