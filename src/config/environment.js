// Pure environment parsing. Keep process.env access at the composition boundary.
export function readDigits(env, name, required = false) {
  const value = env[name] || '';
  if ((required && !value) || (value && !/^\d{8,16}$/.test(value))) {
    throw new Error(name + ' must contain international digits without +');
  }
  return value;
}

export function readInteger(env, name, fallback, min, max) {
  const value = Number(env[name] || fallback);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error('Invalid ' + name);
  }
  return value;
}

export function createRuntimeConfig(env, getLegacyCredential = () => undefined) {
  const config = {
    ownerPhone: readDigits(env, 'OWNER_PHONE'),
    ownerLid: readDigits(env, 'OWNER_LID'),
    pairingPhone: readDigits(env, 'PAIRING_PHONE'),
    get clientId() { return env.JUMIA_CLIENT_ID || getLegacyCredential()?.clientId; },
    clientSecret: env.JUMIA_CLIENT_SECRET,
    get refreshToken() { return env.JUMIA_REFRESH_TOKEN || getLegacyCredential()?.refreshToken; },
    country: env.JUMIA_COUNTRY || 'NG',
    businessClient: env.JUMIA_BUSINESS_CLIENT || 'jumia-ng',
    shopId: env.JUMIA_SHOP_ID || '',
    orderTimeZone: env.JUMIA_ORDER_TIMEZONE,
    pollSeconds: readInteger(env, 'POLL_SECONDS', 30, 15, 3600),
    lookbackDays: readInteger(env, 'ORDER_LOOKBACK_DAYS', 7, 1, 89),
    autoFulfillmentWorkers: readInteger(env, 'AUTO_FULFILLMENT_WORKERS', 4, 1, 8),
    allowPrice: env.ALLOW_PRICE_WRITES === 'true',
    allowActivation: env.ALLOW_ACTIVATION === 'true'
  };
  return config;
}
