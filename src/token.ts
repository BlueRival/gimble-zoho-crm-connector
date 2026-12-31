// The token request and what its answer becomes, written from:
// https://www.zoho.com/crm/developer/docs/api/v8/access-refresh.html (the parameters go in the body; api_domain; the
// accounts server of each data center)
import { Instant } from '@gimble/core';
import { type AuthContext, Credentials, fail, type HttpRequest, type Outcome, SignedIn } from '@gimble/core/connector';
import { apiHosts, authorization, type DataCenter, rest, tokenUrl } from './api.js';
import { classify, classifyToken } from './classify.js';
import { Organizations, Token } from './vendor/auth.js';

export type Form = Readonly<Record<string, string>>;

export const elsewhere = () => fail('response_invalid', 'The CRM named a server that is not one of its data centers.');

/** How the credentials go on a request: the access token, under the name Zoho gives it. */
export function apply(credentials: Credentials) {
  const token = credentials.kind === 'oauth' ? credentials.accessToken : credentials.apiKey;
  return { headers: { authorization: authorization(token) } };
}

export const post = (url: string, operation: string): HttpRequest => ({
  method: 'POST',
  url,
  operation,
  retrySafe: false,
  auth: 'none',
});

/** Asks the accounts server of a data center for a token. */
export async function askToken(ctx: AuthContext, center: DataCenter, value: Form): Promise<Outcome<Token>> {
  const request = { ...post(tokenUrl(center), 'oauth.token'), body: { kind: 'form', value } } as const;
  const got = await ctx.http.json(request, Token, classifyToken);
  return got.ok ? { ok: true, value: got.value.value } : got;
}

interface Origin {
  readonly center: DataCenter;
  /** What the connector needs to ask for the next token. */
  readonly kept?: Form;
}

/** The credentials of a token answer. Its API domain must belong to the data center that gave the token. */
export function credentialsOf(ctx: AuthContext, token: Token, { center, kept = {} }: Origin): Outcome<Credentials> {
  const { protocol, host } = new URL(token.api_domain);
  if (!apiHosts(center).includes(host)) return elsewhere();
  const value = Credentials.parse({
    kind: 'oauth',
    accessToken: token.access_token,
    accessTokenExpiresAt: Instant.parse(new Date(ctx.clock.now() + token.expires_in * 1000).toISOString()),
    attributes: { ...kept, apiDomain: `${protocol}//${host}`, accountsServer: `https://${center.accounts}` },
    ...(token.refresh_token === undefined ? {} : { refreshToken: token.refresh_token }),
  });
  return { ok: true, value };
}

/** The credentials with the organization they belong to. */
export async function signedIn(ctx: AuthContext, credentials: Credentials): Promise<Outcome<SignedIn>> {
  const request: HttpRequest = {
    method: 'GET',
    url: rest(credentials, 'org'),
    operation: 'org.get',
    retrySafe: true,
    auth: 'none',
  };
  const got = await ctx.http.json({ ...request, ...apply(credentials) }, Organizations, classify);
  if (!got.ok) return got;
  const [{ id, company_name: name }] = got.value.value.org;
  const tenant = { tenantId: id, attributes: {}, ...(name ? { name } : {}) };
  return { ok: true, value: SignedIn.parse({ credentials, tenant }) };
}
