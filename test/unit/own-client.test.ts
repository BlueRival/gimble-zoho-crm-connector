import { Instant } from '@gimble/core';
import type { Credentials, HttpClient } from '@gimble/core/connector';
import { describe, expect, it } from 'vitest';
import { authFor } from '../../src/auth.js';
import { scopes } from '../../src/api.js';
import { authContext, fakeHttp } from './http.js';

const client = { dataCenter: 'eu', clientId: 'client-2', clientSecret: 'secret-2' };
const token = {
  access_token: 'access-1',
  api_domain: 'https://www.zohoapis.eu',
  token_type: 'Bearer',
  expires_in: 3600,
};
const org = { org: [{ id: '5725767000000020005', company_name: 'Example Co' }] };
const places = { apiDomain: 'https://www.zohoapis.eu', accountsServer: 'https://accounts.zoho.eu' };
const ids = { clientId: 'client-2', clientSecret: 'secret-2' };
const tenant = { tenantId: '5725767000000020005', name: 'Example Co', attributes: {} };

function own(method: 'clientCredentials' | 'key') {
  const { refresh, ...auth } = authFor({ dataCenter: 'us' });
  const signIn = auth[method];
  if (!signIn || !refresh) throw new Error(method);
  const run = (http: HttpClient, values: Readonly<Record<string, string>>) => signIn.signIn(authContext(http), values);
  return { fields: signIn.fields, signIn: run, refresh, oauth: auth.oauth };
}

describe.each([
  ['clientCredentials', 'organizationId'],
  ['key', 'code'],
] as const)('a sign-in with a client of the customer: %s', (method, last) => {
  it('is offered without a client of the operator, and the sign-in in the browser is not', () => {
    const { fields, oauth } = own(method);
    expect(oauth).toBeUndefined();
    expect(fields.map(({ key }) => key)).toEqual(['dataCenter', 'clientId', 'clientSecret', last]);
    const centers = ['us', 'eu', 'in', 'au', 'jp', 'cn', 'sa', 'ca'];
    expect(fields[0]?.options?.map(({ value }) => value)).toEqual(centers);
  });

  it('asks for a data center when the answer is none of them, and sends nothing', async () => {
    const { http, sent } = fakeHttp([]);
    const got = await own(method).signIn(http, { ...client, dataCenter: 'moon', [last]: '600' });
    expect(got).toMatchObject({ ok: false, error: { code: 'validation_failed', issues: [{ path: 'dataCenter' }] } });
    expect(sent).toEqual([]);
  });

  it('says what to check when the CRM refuses the values', async () => {
    const got = await own(method).signIn(fakeHttp([{ error: 'invalid_client' }]).http, { ...client, [last]: '600' });
    expect(got).toMatchObject({ ok: false, error: { code: 'auth_required' } });
    expect(!got.ok && got.error.message).toContain('self client');
  });

  it('does not blame the values when the answer cannot be read', async () => {
    const got = await own(method).signIn(fakeHttp([{}]).http, { ...client, [last]: '600' });
    expect(got).toMatchObject({ ok: false, error: { code: 'response_invalid', message: 'bad' } });
  });
});

describe.each(['clientCredentials', 'key'] as const)('what goes wrong after the answers: %s', (method) => {
  const answers = { ...client, organizationId: '600', code: '1000.code' };
  const kept: Credentials = {
    kind: 'oauth',
    accessToken: 'a',
    attributes: { ...ids, organizationId: '600', ...places },
  };

  it('refuses a token for an address that is not of the data center', async () => {
    const { http, sent } = fakeHttp([{ ...token, api_domain: 'https://www.zohoapis.eu.evil.test' }]);
    const got = await own(method).signIn(http, answers);
    expect([got.ok || got.error.code, sent.length]).toEqual(['response_invalid', 1]);
  });

  it('gives no credentials when the organization cannot be read', async () => {
    const got = await own(method).signIn(fakeHttp([token, {}]).http, answers);
    expect(got.ok || got.error.code).toBe('response_invalid');
  });

  it('passes on that the CRM refused the next token', async () => {
    const { http } = fakeHttp([{ error: 'invalid_client' }]);
    const got = await own(method).refresh(authContext(http), kept);
    expect(got.ok || got.error.code).toBe('auth_required');
  });

  it('sends the kept secret to no server that is not one of the data centers', async () => {
    const { http, sent } = fakeHttp([]);
    const attributes = { ...kept.attributes, accountsServer: 'https://accounts.example.test' };
    const got = await own(method).refresh(authContext(http), { ...kept, attributes });
    expect([got.ok || got.error.code, sent]).toEqual(['response_invalid', []]);
  });
});

describe('client credentials', () => {
  const form = {
    grant_type: 'client_credentials',
    client_id: 'client-2',
    client_secret: 'secret-2',
    scope: scopes,
    soid: 'ZohoCRM.600',
  };
  const credentials: Credentials = {
    kind: 'oauth',
    accessToken: 'access-1',
    accessTokenExpiresAt: Instant.parse('2026-01-01T01:00:00.000Z'),
    attributes: { ...ids, organizationId: '600', ...places },
  };

  it('asks the data center of the customer for a token, and keeps the answers for the next one', async () => {
    const { http, sent } = fakeHttp([token, org]);
    const got = await own('clientCredentials').signIn(http, { ...client, organizationId: ' 600 ' });
    expect(sent[0]).toMatchObject({
      method: 'POST',
      url: 'https://accounts.zoho.eu/oauth/v2/token',
      auth: 'none',
      body: { kind: 'form', value: form },
    });
    expect(got).toEqual({ ok: true, value: { credentials, tenant } });
  });

  it.each([
    ['us', 'accounts.zoho.com'],
    ['in', 'accounts.zoho.in'],
    ['au', 'accounts.zoho.com.au'],
    ['jp', 'accounts.zoho.jp'],
    ['cn', 'accounts.zoho.com.cn'],
    ['sa', 'accounts.zoho.sa'],
    ['ca', 'accounts.zohocloud.ca'],
  ])('asks the accounts server of the data center %s', async (dataCenter, host) => {
    const { http, sent } = fakeHttp([{ error: 'invalid_client' }]);
    await own('clientCredentials').signIn(http, { ...client, dataCenter, organizationId: '600' });
    expect(sent.map(({ url }) => url)).toEqual([`https://${host}/oauth/v2/token`]);
  });

  it('gets the next token with the kept answers', async () => {
    const { http, sent } = fakeHttp([{ ...token, access_token: 'access-2' }]);
    const got = await own('clientCredentials').refresh(authContext(http), credentials);
    expect(sent.map(({ url, body }) => [url, body])).toEqual([
      ['https://accounts.zoho.eu/oauth/v2/token', { kind: 'form', value: form }],
    ]);
    expect(got).toEqual({ ok: true, value: { ...credentials, accessToken: 'access-2' } });
  });
});

describe('a grant code of a self client', () => {
  const form = { client_id: 'client-2', client_secret: 'secret-2' };
  const lasting = {
    kind: 'oauth',
    accessToken: 'access-1',
    accessTokenExpiresAt: Instant.parse('2026-01-01T01:00:00.000Z'),
    attributes: { ...ids, ...places },
  } as const;
  const credentials: Credentials = { ...lasting, refreshToken: 'refresh-1' };

  it('is traded once, without a return address, and is not kept', async () => {
    const { http, sent } = fakeHttp([{ ...token, refresh_token: 'refresh-1' }, org]);
    const got = await own('key').signIn(http, { ...client, code: '1000.code' });
    const value = { ...form, grant_type: 'authorization_code', code: '1000.code' };
    expect(sent[0]).toMatchObject({ url: 'https://accounts.zoho.eu/oauth/v2/token', body: { kind: 'form', value } });
    expect(sent[0]?.body).toEqual({ kind: 'form', value });
    expect(got).toEqual({ ok: true, value: { credentials, tenant } });
  });

  it('says that a code is used once and ends soon when it is refused', async () => {
    const got = await own('key').signIn(fakeHttp([{ error: 'invalid_code' }]).http, { ...client, code: '1000.old' });
    expect(!got.ok && got.error.message).toContain('new code');
  });

  it('gets the next token with the refresh token and the client of the customer', async () => {
    const { http, sent } = fakeHttp([{ ...token, access_token: 'access-2' }]);
    const got = await own('key').refresh(authContext(http), credentials);
    const value = { ...form, grant_type: 'refresh_token', refresh_token: 'refresh-1' };
    expect(sent[0]?.body).toEqual({ kind: 'form', value });
    expect(got).toEqual({ ok: true, value: { ...lasting, accessToken: 'access-2' } });
  });
});

describe('the sign-in of a person', () => {
  it('cannot be renewed without the client of the operator', async () => {
    const { http, sent } = fakeHttp([]);
    const person: Credentials = { kind: 'oauth', accessToken: 'a', refreshToken: 'r', attributes: places };
    const got = await own('key').refresh(authContext(http), person);
    expect([got.ok || got.error.code, sent]).toEqual(['auth_required', []]);
  });
});
