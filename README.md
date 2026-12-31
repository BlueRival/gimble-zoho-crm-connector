# @gimble/zoho-crm

<img src="https://bluerival.com/oss/gimble/_assets/_mascot/icon_center_300.png" alt="The gimble gibbon" width="180" align="right">

[![Release](https://github.com/BlueRival/gimble-zoho-crm-connector/actions/workflows/release.yml/badge.svg)](https://github.com/BlueRival/gimble-zoho-crm-connector/actions/workflows/release.yml)
[![codecov](https://codecov.io/gh/BlueRival/gimble-zoho-crm-connector/branch/main/graph/badge.svg)](https://codecov.io/gh/BlueRival/gimble-zoho-crm-connector)
[![Quality Gate Status](https://sonarqube.us/api/project_badges/measure?project=BlueRival_gimble-zoho-crm-connector&metric=alert_status)](https://sonarqube.us/summary/new_code?id=BlueRival_gimble-zoho-crm-connector)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/BlueRival/gimble-zoho-crm-connector/badge)](https://scorecard.dev/viewer/?uri=github.com/BlueRival/gimble-zoho-crm-connector)
[![Socket Badge](https://badge.socket.dev/npm/package/@gimble/zoho-crm)](https://badge.socket.dev/npm/package/@gimble/zoho-crm)

**The Zoho CRM connector of [gimble](https://github.com/BlueRival/gimble), which puts one interface in front of many CRM systems.**

[Documentation](https://bluerival.com/oss/gimble/crms#zoho-crm) &middot; [Change log](https://github.com/BlueRival/gimble-zoho-crm-connector/blob/main/CHANGELOG.md)

<br clear="right">

## Setup

Customers can link an account in two ways, and you can offer both:

- **With your client**, in the browser. The customer signs in to Zoho and approves. This takes steps 2 and 5.
- **With a self client of their own**, without a browser. The customer enters its id and secret. This works with
  `new ZohoCrm({})`, without step 2.

### 1. Install

```sh
npm install @gimble/core @gimble/zoho-crm @gimble/express @gimble/storage-postgres
```

### 2. Register a client

You need a Zoho account to register your client with.

From Zoho: [Register your Application](https://www.zoho.com/crm/developer/docs/api/v8/register-client.html) and
[Multi DC Support](https://www.zoho.com/crm/developer/docs/api/v8/multi-dc.html).

1. Open the [API console](https://api-console.zoho.com) and click **GET STARTED**.
2. Choose **Server-based Applications** and click **CREATE NOW**.
3. Enter a client name, the address of your home page, and as the redirect URI the `publicUrl` of your transport, then
   `/zoho-crm/return`, such as `https://app.example.com/api/crm/zoho-crm/return`. A name can hold `_` and `&`
   but no other special character. Click **CREATE**.
4. Copy the client id and the client secret from the **Client Secret** tab.
5. When customers are in other data centers than yours, turn those on in the **Settings** tab. Zoho gives the client another
   secret in each, unless you choose one secret for all.

There are no scopes to set at Zoho. The connector asks for them at sign-in: `ZohoCRM.modules.ALL`, `ZohoCRM.users.READ`,
`ZohoCRM.org.READ`, `ZohoCRM.settings.ALL`, `ZohoCRM.coql.READ` and `ZohoSearch.securesearch.READ`.

### 3. Options

`new ZohoCrm(options)` takes these.

| Option           | Required      | What it is                                                                                                   |
| ---------------- | ------------- | ------------------------------------------------------------------------------------------------------------ |
| `clientId`       | with a client | The client id. It is the same in every data center. With the secret, people can sign in through the browser. |
| `clientSecret`   | with a client | The client secret, or an object with one for each data center: `{ us: '...', eu: '...' }`.                   |
| `dataCenter`     | no            | Where sign-in starts: `us` (the default), `eu`, `in`, `au`, `jp`, `cn`, `sa` or `ca`.                        |
| `defaultVersion` | no            | The version of Zoho CRM's API for new connections. There is one so far, which is the default.                |
| `limits`         | no            | The request limits, in place of the ones under [Request limits](#request-limits).                            |
| `timeoutMs`      | no            | How long one try of a request may take, in milliseconds. The default is 30,000.                              |

Zoho sends a user on to their own data center. Users in China need `dataCenter: 'cn'`.

### 4. Add it to the core

```js
import { createCore } from '@gimble/core';
import { ExpressTransport } from '@gimble/express';
import { ZohoCrm } from '@gimble/zoho-crm';
import { PostgresStorage } from '@gimble/storage-postgres';

const core = createCore({
  encryptionKey: process.env.GIMBLE_KEY,
  storage: new PostgresStorage({ url: process.env.DATABASE_URL }),
  transport: new ExpressTransport({
    app,
    publicUrl: 'https://app.example.com/api/crm',
    userId: (request) => request.session.userId,
  }),
  connectors: [new ZohoCrm({ clientId: '...', clientSecret: '...' })],
});
await core.start();
const zoho = core.connector('zoho-crm');
```

### 5. Link an account

With your client, in the browser. Send the person to `url`, and keep `id` with your customer:

```js
const { id, url } = await zoho.auth.oauth.create({
  userId: request.session.userId,
  successUrl: 'https://app.example.com/crm/linked',
  failureUrl: 'https://app.example.com/crm/not-linked',
});
```

With a self client of the customer and a code made with it. This is what Zoho recommends for an integration that uses a self
client:

```js
const made = await zoho.auth.key.create({
  dataCenter: 'us',
  clientId: '...',
  clientSecret: '...',
  code: '1000...',
});
// { ok: true, id: '...' }
```

With a self client of the customer and no code:

```js
const made = await zoho.auth.clientCredentials.create({
  dataCenter: 'us',
  clientId: '...',
  clientSecret: '...',
  organizationId: '...',
});
```

Then read and write:

```js
const crm = await zoho.connect(id);
const page = await crm.contacts.list({ pageSize: 50 });
```

What each of these does is in the [README of `@gimble/core`](https://github.com/BlueRival/gimble#readme).

### 6. What your customer does

With your client, they sign in to Zoho, pick the organization, and approve the scopes. Each sign-in links one
organization. Revoking a link revokes its refresh token.

With a self client, from Zoho: [Self client](https://www.zoho.com/crm/developer/docs/api/v8/auth-request.html).

1. Open the [API console](https://api-console.zoho.com), choose **Self Client** and click **CREATE NOW**.
2. Copy the client id and the client secret from the **Client Secret** tab.
3. For a code, open the **Generate Code** tab and enter these scopes:
   `ZohoCRM.modules.ALL,ZohoCRM.users.READ,ZohoCRM.org.READ,ZohoCRM.settings.ALL,ZohoCRM.coql.READ,ZohoSearch.securesearch.READ`.
   Choose the longest time, enter a description, click **CREATE**, and pick the organization. A code works once and ends
   within minutes, so enter it at once.
4. Without a code, copy the organization id instead: in Zoho CRM, click your picture, then the name of the organization.

Removing a link that was made with a code revokes its refresh token. One made without a code has none: its last access token
ends within an hour.

## Request limits

The connector paces requests to the limit of Zoho's Free edition, 5 at a time for an organization. Other editions allow 10 to
25 at a time. Zoho also counts credits per day, which the connector does not pace. For another edition, pass its limit:

```js
new ZohoCrm({
  clientId: '...',
  clientSecret: '...',
  limits: [{ kind: 'concurrency', scope: 'tenant', limit: 10 }],
});
```

## Objects

- Users: list, get and search by exact email address (active users only), read only. A user who is not active is an archived user, and is listed only when
  `includeArchived` is set.
- The `type` of every organization is `company`. Vendors are not read.
- Organizations (accounts): list, get, create, update, delete, list deleted, and search by exact name or by domain.
  The domain is that of the website, and a domain that is written becomes the website: Zoho has one field for both.
- Contacts: the same operations, with search by exact email, phone or full name. A last name is required. A contact holds two email
  addresses and one phone number of each kind.
- Leads: the same as contacts, and convert. Converted leads are read, listed and found too, with what they became; Zoho
  refuses to change one. A conversion always has an organization, new or existing, so one without an organization
  gets `unsupported`. A deal made by a conversion needs a close date; without a stage it starts in the first open stage.
- Deals: list, get, create, update, delete, list deleted, and search by exact name. A deal links to one contact. Its outcome follows
  from its stage.
- Pipelines: list and get, read only, with their stages. An account without pipelines has one pipeline of all its stages.
  A pipeline of a layout that is not in use is archived. A deal can go to a pipeline of any layout. Zoho then asks for the
  fields that layout requires, and refuses to convert a lead into a layout that is not mapped to the layout of the lead.
- Tasks, calls and meetings (Zoho's events): list, get, create, update, delete and list deleted. Each links to at most one
  contact, and to at most one organization, deal or lead; a meeting does not link to a lead. A task that is done has the
  status Completed. A task's due date has no time. Without a priority, a task gets the normal one. Adding attendees
  to a meeting sends no invitations.
- The direction and links of a call cannot change. A call that has taken place needs a length of less than 24 hours, and
  one that is still ahead has none. An inbound call of no length is a missed one. Zoho keeps the outcome of outbound calls
  only, so another one with an outcome gets `validation_failed`. A custom field of a call is for outgoing calls or for
  incoming ones, by the section of the call layout it is in, and Zoho drops it from any other call. The connector refuses
  such a write with `validation_failed` and names the field. A missed call keeps none of these fields. A write of a custom
  field costs one more request, for the layouts.
- An address of a kind the record has no place for is kept in the first free place, and is read back with the kind of
  that place.
- Notes: list, get, create, update and delete. Zoho lets only administrators list notes. A note belongs to one record,
  which cannot change. Notes cannot be listed by when they changed.
- Every other field, standard or custom, is in `customFields`. Zoho keeps a rich text field as HTML: its value is that
  text without the tags, and a write replaces the HTML, formatting included. Of a
  converted lead Zoho gives only the first 500 characters or so of such a field. Zoho never keeps a checkbox empty, so
  clearing it unchecks it.
- Deleted records are listed for 60 days. A record that was merged into another is listed as deleted too, without saying
  which record it was merged into.
- The contacts of a deal are its main contact, which comes first, and its contact roles. Zoho gives the roles of one deal at
  a time, so a list or search takes one more request, and one more credit, for each deal of the page. Contacts are added
  without a role, with one request each, and a role that someone gave in Zoho stays. Taking a contact off does not change
  when the deal was last changed.
- Records that changed meanwhile: every record has a `version`, the time of its last change. An update or a delete with an
  older `expectedVersion` returns `conflict` and changes nothing. Zoho counts whole seconds, so a second change within
  the same second is not noticed. For a delete the connector reads the time first, so neither is a change in the moment
  between that and the delete.
- Settings: the home currency and time zone of the organization. An amount in another currency can be written only in an
  organization that has that currency. Otherwise the write returns `validation_failed`.

## Not yet checked against a Zoho CRM organization

These are taken from the documentation, or are not stated in it, and no call to the CRM has confirmed them:

- A sign-in with a self client: the token for client credentials, and the trade of a code without a redirect address.
- The answers a participant can give to a meeting.
- Whether a refresh ever gives a new refresh token.
- How the answer to a used-up daily limit differs from the one to too many requests at a time.
- Whether a deleted note can be restored.

Home page: https://bluerival.com/oss/gimble/crms#zoho-crm

## License

Apache License 2.0. If you need a different license, write to oss@bluerival.com and we will discuss the details.

See [LICENSE](https://github.com/BlueRival/gimble-zoho-crm-connector/blob/main/LICENSE) and [NOTICE](https://github.com/BlueRival/gimble-zoho-crm-connector/blob/main/NOTICE). Versions up to 0.0.20 keep the MIT license
they were released under.
