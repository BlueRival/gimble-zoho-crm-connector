// The sign-in with a self client that the customer makes in Zoho's API console. No browser comes back, and the
// operator needs no client. Written from:
// https://www.zoho.com/crm/developer/docs/api/v8/client-credentials.html (soid; the answer has no refresh token, and
// the same request gives the next access token)
// The page shows the parameters in the address. The connector sends them in the body, where the accounts server reads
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

const centerOf = (answers: Form) =>
  Object.entries(dataCenters).find(([name]) => name === answerTo(dataCenter, answers))?.[1];

const kept = [clientId, clientSecret, organizationId];
const refused = 'The CRM refused these values. Check them against the self client, and check the data center.';

/** The id and secret of the customer's self client, which ask for every token. */
export const clientCredentials: DirectSignIn = {
  fields: [dataCenter, ...kept],
  signIn: async (ctx, values) => {
    const answers = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.trim()]));
    const center = centerOf(answers);
    if (center === undefined) {
      const issues = [{ path: dataCenter.key, message: 'Choose one of the data centers.' }];
      return fail('validation_failed', `This answer is not valid: ${dataCenter.label}.`, { issues });
    }
    const token = await askToken(ctx, center, secretGrant(answers));
    if (!token.ok) {
      return token.error.code === 'auth_required' ? { ...token, error: { ...token.error, message: refused } } : token;
    }
    const keep = Object.fromEntries(kept.map((field) => [field.key, answerTo(field, answers)]));
    const credentials = credentialsOf(ctx, token.value, { center, kept: keep });
    return credentials.ok ? signedIn(ctx, credentials.value) : credentials;
  },
};

/** Asks for the next token. Undefined when the credentials are not from a client of the customer. */
export function renewOwnClient({ attributes }: Credentials) {
  const { apiDomain: _, accountsServer: __, ...answers } = attributes;
  if (answers[clientId.key] === undefined) return undefined;
  return async (ctx: AuthContext, center: DataCenter): Promise<Outcome<Credentials>> => {
    const token = await askToken(ctx, center, secretGrant(answers));
    return token.ok ? credentialsOf(ctx, token.value, { center, kept: answers }) : token;
  };
}
