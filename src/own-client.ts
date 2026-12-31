// The sign-ins with a self client that the customer makes in Zoho's API console. No browser comes back, and the
// operator needs no client. Written from:
// https://www.zoho.com/crm/developer/docs/api/v8/client-credentials.html (soid; the answer has no refresh token, and
// the same request gives the next access token)
// https://www.zoho.com/accounts/protocol/oauth/self-client/authorization-code-flow.html (a code made by hand, traded
// without a redirect address for a refresh token that does not end)
// Both pages show the parameters in the address. The connector sends them in the body, where the accounts server reads
// them too (.agents/decisions.md), so that no secret is in an address.
import {
  type AuthContext,
  type Credentials,
  type DirectSignIn,
  fail,
  type InputField,
  type Outcome,
} from '@gimble/core/connector';
import { type DataCenter, dataCenters, scopes, serviceOrganization } from './api.js';
import { askToken, credentialsOf, type Form, signedIn } from './token.js';

const dataCenter: InputField = {
  key: 'dataCenter',
  label: 'Data center',
  help: 'Where the account is. The address of the CRM in the browser shows it: crm.zoho.eu is Europe.',
  type: 'choice',
  required: true,
  options: [
    { value: 'us', label: 'United States (zoho.com)' },
    { value: 'eu', label: 'Europe (zoho.eu)' },
    { value: 'in', label: 'India (zoho.in)' },
    { value: 'au', label: 'Australia (zoho.com.au)' },
    { value: 'jp', label: 'Japan (zoho.jp)' },
    { value: 'cn', label: 'China (zoho.com.cn)' },
    { value: 'sa', label: 'Saudi Arabia (zoho.sa)' },
    { value: 'ca', label: 'Canada (zohocloud.ca)' },
  ],
};

const clientId: InputField = {
  key: 'clientId',
  label: 'Client ID',
  help: 'From the Client Secret tab of the self client at api-console.zoho.com.',
  type: 'text',
  required: true,
};

const clientSecret: InputField = {
  key: 'clientSecret',
  label: 'Client secret',
  help: 'From the same tab.',
  type: 'secret',
  required: true,
};

const organizationId: InputField = {
  key: 'organizationId',
  label: 'Organization ID',
  help: 'In the CRM, click your picture, then the name of the organization.',
  type: 'text',
  required: true,
};

const code: InputField = {
  key: 'code',
  label: 'Code',
  help: `From the Generate Code tab of the self client, for the scopes ${scopes}. It ends within minutes.`,
  type: 'secret',
  required: true,
};

/** One of the answers. Core lets no sign-in start without the required ones. */
const answerTo = ({ key }: InputField, answers: Form) => answers[key] ?? '';

const clientOf = (answers: Form) => ({
  client_id: answerTo(clientId, answers),
  client_secret: answerTo(clientSecret, answers),
});

const secretGrant = (answers: Form): Form => ({
  grant_type: 'client_credentials',
  ...clientOf(answers),
  scope: scopes,
  soid: serviceOrganization(answerTo(organizationId, answers)),
});

const codeGrant = (answers: Form): Form => ({
  grant_type: 'authorization_code',
  ...clientOf(answers),
  code: answerTo(code, answers),
});

const centerOf = (answers: Form) =>
  Object.entries(dataCenters).find(([name]) => name === answerTo(dataCenter, answers))?.[1];

interface Way {
  readonly last: InputField;
  readonly grant: (answers: Form) => Form;
  /** The answers the next token needs. */
  readonly keep: readonly InputField[];
  /** What to check when the CRM refuses the answers. */
  readonly refused: string;
}

const ownClient = ({ last, grant, keep, refused }: Way): DirectSignIn => ({
  fields: [dataCenter, clientId, clientSecret, last],
  signIn: async (ctx, values) => {
    const answers = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.trim()]));
    const center = centerOf(answers);
    if (center === undefined) {
      const issues = [{ path: dataCenter.key, message: 'Choose one of the data centers.' }];
      return fail('validation_failed', `This answer is not valid: ${dataCenter.label}.`, { issues });
    }
    const token = await askToken(ctx, center, grant(answers));
    if (!token.ok) {
      return token.error.code === 'auth_required' ? { ...token, error: { ...token.error, message: refused } } : token;
    }
    const kept = Object.fromEntries(keep.map((field) => [field.key, answerTo(field, answers)]));
    const credentials = credentialsOf(ctx, token.value, { center, kept });
    return credentials.ok ? signedIn(ctx, credentials.value) : credentials;
  },
});

/** The id and secret of the customer's self client, which ask for every token. */
export const clientCredentials = ownClient({
  last: organizationId,
  grant: secretGrant,
  keep: [clientId, clientSecret, organizationId],
  refused: 'The CRM refused these values. Check them against the self client, and check the data center.',
});

/** A code the customer makes with their self client, traded for a refresh token. */
export const key = ownClient({
  last: code,
  grant: codeGrant,
  keep: [clientId, clientSecret],
  refused:
    'The CRM refused these values. Check the self client and the data center, and make a new code: one works once.',
});

/** Asks for the next token. Undefined when the credentials are not from a client of the customer. */
export function renewOwnClient({ attributes, ...credentials }: Credentials) {
  const { apiDomain: _, accountsServer: __, ...kept } = attributes;
  if (kept[clientId.key] === undefined) return undefined;
  const refreshToken = 'refreshToken' in credentials ? credentials.refreshToken : undefined;
  const form =
    refreshToken === undefined
      ? secretGrant(kept)
      : { ...clientOf(kept), grant_type: 'refresh_token', refresh_token: refreshToken };
  return async (ctx: AuthContext, center: DataCenter): Promise<Outcome<Credentials>> => {
    const token = await askToken(ctx, center, form);
    return token.ok ? credentialsOf(ctx, token.value, { center, kept }) : token;
  };
}
