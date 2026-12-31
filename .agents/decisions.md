# Decisions about Zoho CRM

What this connector does where Zoho CRM leaves a choice, and what is not settled yet. "The contract", "the spec" and section
numbers without a file name mean the documents in https://github.com/BlueRival/gimble/tree/main/.agents.

- Notes: `vendors/zoho-crm.md`.
- API: REST API version 8, pinned in one constant. `apiBase` is `<api_domain>/crm/v8`.
- Sign-in: `oauth`, `clientCredentials` and `key`. For `oauth`, Zoho sends `state` back to the return
  address: its pages do not say so, and each of the sign-ins made in an account in December 2026 had it. A refusal comes
  back with `error=access_denied`; whether `state` comes with it is not known. The app is made as a server-based client, with `access_type=offline` so a refresh token comes
  back. Data centers: the redirect carries `accounts-server`, and `exchange` sends the code to that
  accounts server (any other host fails with `invalid_client`). The token response's `api_domain` is kept in
  `credentials.attributes.apiDomain` and the accounts server in `credentials.attributes.accountsServer`, which
  `refresh` and `revoke` use. The client secret can differ per data center, so the option `clientSecret` is one secret, or
  one per data center. Access tokens last 60 minutes. Refresh tokens do not expire, but a user keeps at most
  20 and the 21st invalidates the oldest (a README note says so). The vendor allows 10 refreshes per 10 minutes per
  refresh token, which core's refresh coordination keeps far below. `pkce: false` (not documented).
  Whether a refresh ever gives a new refresh token is not known. Revoke endpoint exists.
- `clientCredentials` and `key` use a self client that the customer makes at api-console.zoho.com, so they need no options.
  `clientCredentials` takes its id and secret and the organization id, and asks for each access token again, since the
  answer has no refresh token. `key` takes a grant code made by hand (Zoho has no static API key), which is traded once
  for a refresh token and not kept. Both keep the id and secret in `credentials.attributes`, which core stores encrypted.
  A person names the data center, because no redirect does. The pages show the parameters in the address. They go in the
  body: calls on 2026-12-31 showed that the accounts server reads `grant_type`, `client_id` and `client_secret` there.
  `invalid_code` stands for a code that is wrong, used or too old, so the message says to make a new one. Zoho recommends
  the grant code over client credentials for an integration. Not seen in an account yet: a token for either way, and the
  trade without `redirect_uri`, which one page leaves out for a self client and another asks for.
- One organization per sign-in: tokens belong to one organization in one environment (production, sandbox, developer;
  the consent screen asks which organization). `tenant.tenantId` is the organization id from the organization
  endpoint (unsettled). `TenantSettings` from the same endpoint.
- allowedHosts: one table in one constant, per data center: the accounts server (`accounts.zoho.com`,
  `accounts.zoho.eu`, `accounts.zoho.in`, `accounts.zoho.com.au`, `accounts.zoho.jp`, `accounts.zoho.com.cn`,
  `accounts.zoho.sa`, `accounts.zohocloud.ca`) and its API hosts (`www.`, `sandbox.` and `developer.` in front of the
  data center's `zohoapis` domain). An `accounts-server` or `api_domain` outside the table fails the grant with
  `response_invalid`. The API domains of the data centers the docs do not show are unsettled.
- Objects:
  - user: `users`, read only; every user, the inactive ones included, with the type `AllUsers`.
  - `status` of an organization, contact, lead and deal is always `active`: nothing deactivates one. The field
    `Record_Status__s` has the values `Trash`, `Available` and `Draft`, seen in an account's field list, and none of
    them means deactivated.
  - organization: `type` is always `company`, the one kind this connector gives. `Accounts`; `domain` is read from `Website` and written to it by core's `domainToWebsite`. contact: `Contacts`; `organizationId` from the `Account_Name` lookup.
  - lead: `Leads`. `converted` from `Converted__s`; ids of the converted records from the convert fields. A get and a search
    ask with `converted=both`, and every query has `Converted__s is not null` in its criteria: without them the vendor
    leaves converted leads out.
  - lead convert: declared, one call. `existing` contact and organization map to the vendor's `Contacts` and `Accounts`
    ids; `create` lets the vendor create them. `organization: none` is `unsupported` (unsettled whether the vendor allows
    it). The vendor needs a close date on the deal, so a `deal` without `closeDate` is `validation_failed`.
  - deal: `Deals`. `outcome` from the stage's forecast type (`Open`, `Closed Won`, `Closed Lost`).
  - `contactIds` of a deal is `Contact_Name`, then its contact roles. No API page describes the roles, so this is from calls
    to an account on 2026-12-30 and 2026-12-31. `GET /Deals/{id}/Contact_Roles` gives them, 200 a page, with 204 for none
    and 400 `INVALID_DATA` for a deal that is gone. It is one request for each deal of a page: a list ignores the field,
    COQL refuses it, and the module `DealContactRole` answers a query with `OAUTH_SCOPE_MISMATCH` under the scopes the
    connector asks for. The main contact can be missing from the roles, so both are read.
  - A write of `contactIds` names no role, because gimble has no field for one. A contact that becomes `Contact_Name` is
    added to the roles with an empty role, and stays when another takes its place, so each contact that is missing takes a
    turn, one request each, and the main one comes last. `DELETE /Deals/{id}/Contact_Roles/{contact}` then takes off the
    contacts that are not wanted. The first request carries the other changes and the expected version. Taking a
    contact off does not change `Modified_Time`, so `modifiedSince` does not see it.
  - `closedAt` of a deal is when it came to the closed stage it is in. No API page describes it, so this is from calls to
    an account on 2026-12-28. `GET /Deals/{id}` has `Stage_Modified_Time`, which changes with the stage and with nothing
    else. A list leaves it empty and a query refuses it, so lists and searches read the module `DealHistory` with one more
    query for each 100 closed deals: it has a row for each stage a deal came to, and the row with an empty `Moved_To__s`
    is the present one. An `in` takes at most 100 values. A deal that is opened and closed again has the later time.
  - pipeline: the pipelines API, read for each deal layout. A layout without pipelines gives one pipeline from
    the `Stage` picklist, with the id `default`. A deal holds its pipeline and stage by name, so the stored names are the ids. The values of the
    `Stage` field carry the forecast type and the probability of each stage (from the vendor's SDK), so a read of deals
    reads that field too.
  - task: `Tasks`; `done` is the status `Completed`. call: `Calls`; the length is read from the field in seconds and
    written as minutes and seconds, which is what an account keeps although the API pages say hours and minutes. meeting: `Events`; a query does not give the participants, so a list reads them with a
    second request, and a write sends no invitations. email: not declared.
  - Links: `Who_Id` is a contact and `What_Id` any other record, with its module in `$se_module`. A list asks for the id
    of the record in `What_Id` per module (`'What_Id->Accounts.id'`), because a query does not name the module.
  - note: `Notes`, with its own endpoints, not queries: `GET /Notes` by page, for administrators only, without
    `modifiedSince` and without a list of deleted notes.
- Sync: `list` uses the query language (COQL), because the plain list endpoint returns at most 50 fields per call:
  `Modified_Time` at or after `modifiedSince`, ordered by `Modified_Time` and `id`, 2,000 rows per call. A query can
  reach 100,000 rows, so the cursor keeps the last timestamp and id and starts a new query from there
  (`modifiedSince: reliable`). `get` uses the record endpoint.
- Deletes: the deleted-records endpoint with `If-Modified-Since`; entries stay 60 days (recycle bin) or 120 days
  (permanent). An organization merged into another is in the list at once, as `permanent`, with no name and without the id
  of the one that is left, so `mergedInto` is never given (seen on 2026-12-27).
- Search: names, `Email` and `Website` with COQL, which sees a record as soon as it is written. The name of a contact and
  a lead is `Full_Name`: the docs show it only in the select list, and in an account on 2026-12-28 `=` and `like` on it
  found contacts and leads, in any letter case.
  The vendor has no search of users, so a search page of users is one page of the user list with only the exact email
  addresses kept. Phone numbers with the
  search endpoint's `phone` parameter, which finds a number in any phone field however it is written, but misses
  records written a moment ago and needs the vendor's search scope as well. The exact value is always checked again.
  `searchConsistency: eventual`, for the phone search.
- Concurrency: `optimisticConcurrency: true`. The version is `Modified_Time`, in whole seconds. An update sends it as
  `If-Unmodified-Since`; seen in an account on 2026-12-27, an older time answers 412 `ALREADY_MODIFIED` for every module
  and for notes. A delete takes no notice of that header, so a delete with a version reads the time first, and a change
  in the moment between the two is not noticed. The composite call could do both in one, but needs a scope of its own,
  so every user would have to sign in again. Clearing a field sends `null`.
- Writes: at most 100 records per call; a `207` means some records failed, each with its own code.
- Custom fields: the field metadata endpoint. The key is the field's API name. Type mapping: `text` text;
  `integer`, `bigint`, `decimal` number; `percent` percent; `currency` money; `boolean`; `date`; `datetime`;
  `picklist` enum and `multiselectpicklist` multi_enum, with the actual value as the option key; `email`; `phone`;
  `website` url; `lookup` reference; `ownerlookup` and `userlookup` user; every other type unknown.
- Money: the organization's home currency, unless it has several. Then every module with amounts has a picklist
  `Currency`, which holds the ISO code of the record (seen in an account with two currencies on 2026-12-30). A create
  with a code the account does not have answers 201 and stores the home currency, and a change with one answers 400
  `INVALID_DATA`, so the connector refuses a code the picklist does not list. A change of `Currency` alone converts the
  amount; sent with the amount, both are stored as given.
- Limits: the daily budget is in credits per call over a rolling 24 hours, which the limiter does not count, so there
  is no `daily_quota` rule; quota readings from the remaining-credits header, which the vendor sends only past half
  the budget. `concurrency` per tenant 5 by default (the Free edition; the option `limits` replaces it, with 10 to
  25 on paid editions), and `concurrency` 10 for every `<object>.list` operation and `lead.convert`, which the vendor counts
  separately.
- Errors: `{ code, details, message, status }`, per record. `INVALID_DATA`, `MANDATORY_NOT_FOUND`,
  `REQUIRED_PARAM_MISSING` are `validation_failed`. `DUPLICATE_DATA` is `duplicate`. `ID_ALREADY_CONVERTED` is
  `conflict`. `RECORD_LOCKED` and `NOT_APPROVED` are `rejected`. `NO_PERMISSION` and `OAUTH_SCOPE_MISMATCH`
  are `permission_denied`. `429` is `rate_limited`, or `quota_exhausted` when it is the daily budget.
- Unsettled: the API domains of the CA, SA, JP, IN and AU data centers;
  refresh request parameters and rotation; PKCE; Retry-After; how a daily-budget `429` differs from a concurrency
  `429` (30 calls at once were all answered); the field types COQL cannot select.
- Settled in an account with two deal layouts on 2026-12-30: the layout every account has carries `generated_type`
  `system` and is not always the first of the list. A deal in a pipeline of another layout has to name that layout: a
  create without it is refused with `MAPPING_MISMATCH`, a change without it answers 200 and leaves the deal in a layout
  that lacks the pipeline, and a lead conversion without it answers 200 and drops the pipeline. Naming a layout makes the
  fields it requires required, so the connector names one only when the deal is in another. A conversion that names a
  layout the account has not mapped to the layout of the lead is refused with `INVALID_DATA`.
- Settled in an account on 2026-12-27: `GET /org` gives `iso_code`, `time_zone`, `zgid` and `mc_status` (whether the
  organization has several currencies). A query without a `where` answers `SYNTAX_ERROR`, one with a `limit` over 2,000
  `LIMIT_EXCEEDED`, and a time with fractions of a second `INVALID_QUERY`.

- Seen in an account on 2026-12-27:
  - An all-day event sent from 00:00:00 to 23:59:59 is kept so. A query gives the stored name of a stage.
  - Converting a lead with neither record named makes a contact, and an account when the lead has an organization name. With no
    organization name there is no account. A converted lead cannot be changed (`INVALID_DATA`) and can be deleted.
  - A query refuses every field with `virtual_field: true` or `visible: false`, and `CTI_Entry` and `Participants`. It
    answers `Record_Status__s` with a code and `Reminder` with a time, though both are picklists. All of these are
    `unsupported`, so no query names them.
  - A picklist field keeps any text it is given: the actual value, the shown one, or neither. A read gives the key of the
    option for either of the first two. `-None-` empties the field, so it is no option.
  - A past call needs a length below 24 hours, and a future one is refused with a length. An inbound call of `00:00` is
    refused; a missed one always has it. The result is kept for outbound calls only and dropped without an error, so the
    connector refuses it. A call with a contact or lead must keep one, so the links are written on create only.
  - An email participant is written with `Email`. An update keeps every participant it does not name; `_delete: null` on
    one takes it away.
  - A task without a priority gets `Normal`, so the priority cannot be cleared.

- Webhooks are for version 2 of gimble (https://github.com/BlueRival/gimble/issues/80). The connector read them until
  0.0.18, whose `src/changes.ts` holds the working code. How it worked: one notification channel for all the modules of a watch and the secret as its token, which
  comes back in the body. A channel lasts a week at most, and one hour when more is asked, so it is opened for a week less
  five minutes, and `endsAt` is the earliest expiry in the answer. Notes and pipelines have no notifications. A
  notification names no account, and gives the time it was sent and not the time of the change, so there is no `at`.
- What notifications send, seen in an account on 2026-12-27 with organizations, a contact, a deal, leads, a task and a
  meeting:
  - The address keeps its query, which holds the id of the watch, and the body repeats it in `query_params`.
  - The operations are `insert`, `update` and `delete`, one record per notification, within about 2 seconds.
  - A record restored from the recycle bin sends an `update` of `Record_Status__s`, and so do the task and the meeting
    that were deleted and restored with their organization. So a restore is `updated`.
  - A merge of two organizations sends nothing within a minute, neither for the one that is gone nor for the one that is left.
  - A converted lead sends an `update`, and the organization and the contact it became an `insert` each.
  - Closing a channel that is closed answers 400 `NOT_SUBSCRIBED`, which is `not_found`.
- The sign-in asked for `ZohoCRM.notifications.CREATE` and `ZohoCRM.notifications.DELETE` then, and no longer does.
- Unsettled for webhooks: a channel with `users.all` is opened, but whether a change of a user is reported has not been
  seen; whether a merge of contacts, leads or deals is reported.
