# @gimble/zoho-crm

<img src="https://bluerival.com/oss/gimble/_assets/_mascot/icon_center_300.png" alt="The gimble gibbon" width="180" align="right">

[![Release](https://github.com/BlueRival/gimble-zoho-crm-connector/actions/workflows/release.yml/badge.svg)](https://github.com/BlueRival/gimble-zoho-crm-connector/actions/workflows/release.yml)
[![codecov](https://codecov.io/gh/BlueRival/gimble-zoho-crm-connector/branch/main/graph/badge.svg)](https://codecov.io/gh/BlueRival/gimble-zoho-crm-connector)
[![Quality Gate Status](https://sonarqube.us/api/project_badges/measure?project=BlueRival_gimble-zoho-crm-connector&metric=alert_status)](https://sonarqube.us/summary/new_code?id=BlueRival_gimble-zoho-crm-connector)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/BlueRival/gimble-zoho-crm-connector/badge)](https://scorecard.dev/viewer/?uri=github.com/BlueRival/gimble-zoho-crm-connector)
[![Socket Badge](https://badge.socket.dev/npm/package/@gimble/zoho-crm)](https://badge.socket.dev/npm/package/@gimble/zoho-crm)

**The Zoho CRM connector of [gimble](https://github.com/BlueRival/gimble), which puts one interface in front of many CRM systems.**

[Documentation](https://bluerival.com/oss/gimble/zoho-crm) &middot; [Change log](https://github.com/BlueRival/gimble-zoho-crm-connector/blob/main/CHANGELOG.md)

<br clear="right">

## Status

An early preview at version 0.0.x: the interface will change. It is built from the vendor's API documentation and official SDK, and **not yet tested against a real Zoho CRM account**.

## Setup

You need a Zoho account to register your client with.

### 1. Install

```sh
npm install @gimble/server @gimble/zoho-crm
```

### 2. Register a client

From Zoho: [Register your Application](https://www.zoho.com/crm/developer/docs/api/v8/register-client.html) and
[Multi DC Support](https://www.zoho.com/crm/developer/docs/api/v8/multi-dc.html).

1. Open the [API console](https://api-console.zoho.com) and click **GET STARTED**.
2. Choose **Server-based Applications** and click **CREATE NOW**.
3. Enter a client name, the address of your home page, and your return address as the redirect URI. A name can hold `_` and `&`
   but no other special character. Click **CREATE**.
4. Copy the client id and the client secret from the **Client Secret** tab.
5. When customers are in other data centers than yours, turn those on in the **Settings** tab. Zoho gives the client another
   secret in each, unless you choose one secret for all.

There are no scopes to set at Zoho. The connector asks for them at sign-in: `ZohoCRM.modules.ALL`, `ZohoCRM.users.READ`,
`ZohoCRM.org.READ`, `ZohoCRM.settings.ALL`, `ZohoCRM.coql.READ`, `ZohoCRM.notifications.CREATE`,
`ZohoCRM.notifications.DELETE` and `ZohoSearch.securesearch.READ`.

### 3. Options

| Option           | Required | What it is                                                                                      |
| ---------------- | -------- | ----------------------------------------------------------------------------------------------- |
| `clientId`       | yes      | The client id. It is the same in every data center.                                             |
| `clientSecret`   | yes      | The client secret, or an object with one for each data center: `{ us: '...', eu: '...' }`.      |
| `dataCenter`     | no       | Where sign-in starts: `us` (the default), `eu`, `in`, `au`, `jp`, `cn`, `sa` or `ca`.           |
| `defaultVersion` | no       | The version of the vendor's API for new connections. There is one so far, which is the default. |
| `timeoutMs`      | no       | How long a request may take, in milliseconds. The default is 30,000.                            |

Zoho sends a user on to their own data center. Users in China need `dataCenter: 'cn'`.

### 4. Link an account

The code of a link is the same for every CRM. The [functions of `@gimble/server`](https://github.com/BlueRival/gimble#functions)
say what `setup`, `connection` and `update` are. [`createApp`](https://github.com/BlueRival/gimble#createapp) does these
steps for you; its return address is `<publicUrl>/callback`.

```js
import { connect, continueSetup, startSetup } from '@gimble/server';
import { zohoCrm } from '@gimble/zoho-crm';

const options = { clientId: '...', clientSecret: '...' };
const returnUrl = 'https://app.example.com/crm/callback';

const step = await startSetup({ connector: zohoCrm, options, returnUrl });
// { ok: true, value: { kind: 'redirect', setup: '...', url: 'https://...' } }: send the browser to `url`

// At the return address, with the `setup` you kept and the query of the request:
const ready = await continueSetup({ connector: zohoCrm, options, setup, input: Object.fromEntries(url.searchParams) });
// { ok: true, value: { kind: 'ready', connection: '...' } }: store `connection` as a secret

const opened = await connect({ connector: zohoCrm, options, connection, update });
```

### 5. What your customer does

They sign in to Zoho, pick the organization, and approve the scopes. Each sign-in links one organization. Revoking a link
revokes its refresh token.

To receive changes, see [Changes](#changes).

## Live test

`npm run test:live` runs the connector checks against a real Zoho CRM organization. It is never part of
`npm test` or CI. It reads these environment variables, and stops before any request when a required one is missing:

| Variable                    | What it holds                                                                                                                                                                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GIMBLE_ZOHO_CLIENT_ID`     | Required: the client id of your server-based client, in the US data center.                                                                                                                                         |
| `GIMBLE_ZOHO_CLIENT_SECRET` | Required: its client secret.                                                                                                                                                                                        |
| `GIMBLE_LIVE_SEED`          | Optional: the number that picks the test data. Each run logs the seed it used, so a failing run can be repeated.                                                                                                    |
| `GIMBLE_LIVE_PROFILE`       | Optional: `hard` writes names with quotes and accents and empties every field that can be emptied.                                                                                                                  |
| `GIMBLE_LIVE_RECORD`        | Optional: `1` saves every call of the run under `test/fixtures/`, without tokens and with the account replaced, for `npm test` to replay. Read the files before you commit them.                                    |
| `GIMBLE_LIVE_ADDRESS`       | Optional: a public https address that forwards to `http://localhost:8766` on your machine, such as that of a tunnel. With it, the run also checks that the CRM reports the records it creates, updates and deletes. |

The first run prints an address. Open it in a browser and sign in to the test account. The browser then returns to
`http://localhost:8765/callback` on your machine, so add that address to the app at the CRM first. The run keeps the
connection in `.env.connection`, which git ignores, and later runs use it without a sign-in. That file holds the
credentials of the account. Delete it to sign in again.

The run creates records and deletes them at the end. Use an account that holds nothing else.

## Request limits

The connector paces requests to the limit of Zoho's Free edition, 5 at a time for an organization, and to 10 at a time
for lists, searches and lead conversions. Other editions allow 10 to 25 at a time; pass your edition's limit in
`limitsOverride` to use it. Zoho also counts credits per day, which the connector does not pace.

## Objects

- Users: list, get and search by exact email address (active users only), read only. A user who is not active is an archived user, and is listed only when
  `includeArchived` is set.
- Companies (accounts): list, get, create, update, delete, list deleted, and search by exact name or by domain.
- Contacts: the same operations, with search by exact email or phone. A last name is required. A contact holds two email
  addresses and one phone number of each kind.
- Leads: the same as contacts, and convert. Converted leads are read, listed and found too, with what they became; Zoho
  refuses to change one. A conversion always has a company, new or existing, so one without a company
  gets `unsupported`. A deal made by a conversion needs a close date; without a stage it starts in the first open stage.
- Deals: list, get, create, update, delete, list deleted, and search by exact name. A deal links to one contact. Its outcome follows
  from its stage.
- Pipelines: list and get, read only, with their stages. An account without pipelines has one pipeline of all its stages.
  A pipeline of a layout that is not in use is archived.
- Tasks, calls and meetings (Zoho's events): list, get, create, update, delete and list deleted. Each links to at most one
  contact, and to at most one company, deal or lead; a meeting does not link to a lead. A task that is done has the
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
- Deleted records are listed for 60 days.
- Settings: the home currency and time zone of the organization. An amount in another currency can be written only in an
  organization with several currencies.

## Changes

`crm.changes.watch` opens a Zoho notification channel, and `crm.changes.stop` closes it. It reports users, companies,
contacts, leads, deals, tasks, calls and meetings that are created, updated or deleted. Notes and pipelines are not
reported.

- A channel lasts a week at most. Start a watch that `replaces` it before its `endsAt`.
- Zoho does not say when a record changed, so a change has no `at`.
- A user who signed in before the connector asked for the notification scopes must sign in again.

## Not yet checked against a Zoho CRM organization

These are taken from the documentation, or are not stated in it, and wait for the live tests:

- Whether a deal can be put in a pipeline of a layout that is not the user's default one.
- The answers a participant can give to a meeting.
- How Zoho marks merged records.
- Whether a refresh ever gives a new refresh token.
- How the answer to a used-up daily limit differs from the one to too many requests at a time.
- Whether a deleted note can be restored.
- The names of the operations in a notification, whether changes of users are reported, and how a restored or merged
  record is reported.
- Whether closing a notification channel that has expired is an error.

Home page: https://bluerival.com/oss/gimble/zoho-crm
