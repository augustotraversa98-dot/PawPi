import { describe, it, expect } from 'vitest';
import { porsagerSsl, pgPoolSsl, databaseCertificateChecked } from './dbSsl.js';

const CA = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----';

describe('database TLS', () => {
  it('keeps the previous behaviour when nothing is set', () => {
    expect(porsagerSsl({})).toBe('require');
    expect(pgPoolSsl({})).toEqual({ rejectUnauthorized: false });
    expect(databaseCertificateChecked({})).toBe(false);
  });
  it('checks the certificate once the CA is set, with literal \\n accepted', () => {
    const env = { DATABASE_CA_CERT: CA.replace(/\n/g, '\\n') };
    expect(porsagerSsl(env)).toEqual({ ca: CA, rejectUnauthorized: true });
    expect(pgPoolSsl(env)).toEqual({ ca: CA, rejectUnauthorized: true });
    expect(databaseCertificateChecked(env)).toBe(true);
  });
  it('ignores a value that is not a certificate, and DATABASE_SSL=disable wins', () => {
    expect(porsagerSsl({ DATABASE_CA_CERT: 'oops' })).toBe('require');
    expect(porsagerSsl({ DATABASE_SSL: 'disable', DATABASE_CA_CERT: CA })).toBe(false);
    expect(pgPoolSsl({ DATABASE_SSL: 'disable' })).toBe(false);
  });
});
