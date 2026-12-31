// Sign-in, token refresh and revoke, written from:
// https://www.zoho.com/crm/developer/docs/api/v8/auth-request.html (authorize; accounts-server in the redirect)
// https://www.zoho.com/crm/developer/docs/api/v8/access-refresh.html (the code exchange)
// https://www.zoho.com/crm/developer/docs/api/v8/refresh.html
// https://www.zoho.com/crm/developer/docs/api/v8/revoke-tokens.html (POST with ?token=)
import {
  type AuthContext,
  type BrowserSignIn,
  type ConnectorAuth,
  type Credentials,
  fail,
  type Outcome,
} from '@gimble/core/connector';
import { authorizeUrl, dataCenters, revokeUrl, scopes } from './api.js';
import { classifyToken } from './classify.js';
import type { Options } from './options.js';
import { clientCredentials, key, renewOwnClient } from './own-client.js';
import { apply, askToken, credentialsOf, elsewhere, type Form, post, signedIn } from './token.js';

const centers = Object.entries(dataCenters).map(([name, center]) => ({ name, center }));

/** The data center with this accounts server, or nothing when it is not one of Zoho's. */
const centerAt = (accountsServer: string | undefined) =>
  centers.find(({ center }) => `https://${center.accounts}` === URL.parse(accountsServer ?? '')?.origin);

async function revoke(ctx: AuthContext, credentials: Credentials): Promise<Outcome<void>> {
  const found = centerAt(credentials.attributes['accountsServer']);
  if (found === undefined) return elsewhere();
  if (credentials.kind !== 'oauth' || credentials.refreshToken === undefined) return { ok: true, value: undefined };
  const request = { ...post(revokeUrl(found.center), 'oauth.revoke'), query: { token: credentials.refreshToken } };
  const got = await ctx.http.text(request, classifyToken);
  return got.ok ? { ok: true, value: undefined } : got;
}

/** The client of the operator. */
interface Client {
  readonly clientId: string;
  readonly clientSecret: NonNullable<Options['clientSecret']>;
}

/** Asks an accounts server for a token, with the client's secret for its data center. */
function tokenFrom({ clientId, clientSecret }: Client) {
  const secretAt = (name: string) =>
    typeof clientSecret === 'string'
      ? clientSecret
      : Object.entries(clientSecret).find(([center]) => center === name)?.[1];
  return async (ctx: AuthContext, server: string | undefined, form: Form): Promise<Outcome<Credentials>> => {
    const found = centerAt(server);
    if (found === undefined) return elsewhere();
    const secret = secretAt(found.name);
    if (secret === undefined) {
      const failure = fail('rejected', 'This application is not set up for the region of this CRM account.');
      return { ...failure, diagnostic: { message: `The options have no client secret for ${found.name}.` } };
    }
    const token = await askToken(ctx, found.center, { ...form, client_id: clientId, client_secret: secret });
    return token.ok ? credentialsOf(ctx, token.value, found) : token;
  };
}
type AskWithClient = ReturnType<typeof tokenFrom>;

/**
 * The sign-in of a person at the data center of the options. The browser comes back with `code`, `state` and
 * `accounts-server`, the server of the person's own data center.
 */
const browserSignIn = (clientId: string, start: Options['dataCenter'], token: AskWithClient): BrowserSignIn => ({
  fields: [],
  // The docs name no PKCE parameters.
  pkce: false,
  authorizationUrl: ({ returnUrl, state }) => {
    const query = { client_id: clientId, redirect_uri: returnUrl, state, scope: scopes };
    const asked = new URLSearchParams({ ...query, response_type: 'code', access_type: 'offline' });
    return { ok: true, value: `${authorizeUrl(dataCenters[start])}?${asked.toString()}` };
  },
  exchange: async (ctx, { returnUrl, returned }) => {
    const form = { grant_type: 'authorization_code', code: returned['code'] ?? '', redirect_uri: returnUrl };
    const got = await token(ctx, returned['accounts-server'], form);
    return got.ok ? signedIn(ctx, got.value) : got;
  },
});

/** The sign-in of a person, when the options have the id and secret of a client. */
function withClient({ clientId, clientSecret, dataCenter }: Options) {
  if (clientId === undefined || clientSecret === undefined) return undefined;
  const token = tokenFrom({ clientId, clientSecret });
  return { token, oauth: browserSignIn(clientId, dataCenter, token) };
}

/** The ways to sign in: a client of the customer always, and the browser when the options have a client. */
export function authFor(options: Options): ConnectorAuth {
  const client = withClient(options);
  return {
    apply,
    revoke,
    clientCredentials,
    key,
    ...(client === undefined ? {} : { oauth: client.oauth }),
    refresh: async (ctx, credentials) => {
      const server = credentials.attributes['accountsServer'];
      const renew = renewOwnClient(credentials);
      if (renew !== undefined) {
        const found = centerAt(server);
        return found === undefined ? elsewhere() : renew(ctx, found.center);
      }
      if (client === undefined || credentials.kind !== 'oauth' || credentials.refreshToken === undefined) {
        return fail('auth_required', 'These credentials cannot be refreshed. Sign in again.');
      }
      return client.token(ctx, server, { grant_type: 'refresh_token', refresh_token: credentials.refreshToken });
    },
  };
}
