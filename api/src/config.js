import {isIP} from 'node:net';

const developmentSecret = 'workout-tracker-development-session-secret-32chars';

export const readConfig = (env = process.env) => {
  const production = env.NODE_ENV === 'production';
  const secret = env.SESSION_SECRET || developmentSecret;
  const secureCookies = env.COOKIE_SECURE === undefined ? production : env.COOKIE_SECURE === 'true';
  const rawProxy = env.TRUST_PROXY ?? (production ? 'uniquelocal' : 'false');
  const validProxy = value => {
    if (['uniquelocal', 'loopback', 'linklocal'].includes(value)) return true;
    const [address, prefix, extra] = value.split('/');
    const family = isIP(address);
    return Boolean(family) && extra === undefined && (prefix === undefined || (/^\d+$/.test(prefix) && Number(prefix) <= (family === 4 ? 32 : 128)));
  };
  if (rawProxy !== 'false' && !rawProxy.split(',').every(value => validProxy(value.trim()))) throw new Error('TRUST_PROXY must be false or trusted proxy IP addresses/CIDRs');
  const trustProxy = rawProxy === 'false' ? false : rawProxy;
  if (production && (Buffer.byteLength(secret) < 32 || /development|replace|change.?me/i.test(secret))) {
    throw new Error('Production requires a private SESSION_SECRET of at least 32 bytes');
  }
  if (production && !secureCookies) throw new Error('Production requires COOKIE_SECURE=true and HTTPS');
  if (production && !trustProxy) throw new Error('Production requires TRUST_PROXY for the HTTPS reverse proxy');
  return {production, secret, secureCookies, trustProxy,
    allowRegistration: env.ALLOW_REGISTRATION === undefined ? !production : env.ALLOW_REGISTRATION === 'true'};
};
