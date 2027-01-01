# Change log

## 0.1.5 - 2027-01-01

- SECURITY.md says that version 0 is strictly for non-production use, and that all our software is used at your own risk and has no warranty.
- SECURITY.md no longer promises a time for an answer or a fix for version 0.

## 0.1.4 - 2026-12-31

- Fixed: a new record with an amount in a currency the account does not have was stored in the home currency. The write now returns `validation_failed`.

## 0.1.3 - 2026-12-31

- A customer can link an account with a code made with their own self client.

## 0.1.2 - 2026-12-31

- A customer can link an account with the client id and secret of their own self client, without a browser.
- `clientId` and `clientSecret` are optional. Without them, there is no sign-in in the browser.

## 0.1.1 - 2026-12-31

- The contacts of a deal hold every contact, not only the main one, and can be written.

## 0.1.0 - 2026-12-31

- `companies` are now `organizations`, and every name with company in it follows, such as `organizationId`.
- Every organization has the type `company`.
- Needs `@gimble/core` 0.1.

## 0.0.21 - 2026-12-30

- Changed: the license is now the Apache License 2.0, which includes a patent grant. It was MIT. Versions up to 0.0.20 keep the MIT license.

## 0.0.20 - 2026-12-30

- Fixed: a deal can be created in, moved to, and converted into a pipeline of a layout that is not the standard one.
- Fixed: the default pipeline is the one of the standard layout, whatever the order Zoho lists the layouts in.

## 0.0.19 - 2026-12-30

- Breaking: `ZohoCrm` replaces the earlier exports, and needs `@gimble/core` 0.0.208 or later.
- Breaking: reports of changes are gone until version 2 of gimble.
- Added: the `limits` option.
- Fixed: the `timeoutMs` option.

## 0.0.18 - 2026-12-29

- Added: `closedAt` of a deal, the moment it was won or lost.

## 0.0.17 - 2026-12-29

- README: the section "Status" is gone.

## 0.0.16 - 2026-12-29

- The package now needs `@gimble/core`, the new name of `@gimble/server`. Install `@gimble/core` and change your imports to it.

## 0.0.15 - 2026-12-28

- Companies: the domain can be written. It is kept in the website.

## 0.0.14 - 2026-12-28

- Companies, contacts, leads and deals report their status.

## 0.0.13 - 2026-12-28

- Contacts and leads are found by their exact full name.

## 0.0.12 - 2026-12-27

- Fix: `changes.stop` succeeds for a watch that already ended.
- Correct the README: a merged record is in the list of deleted records.
- Document how merged, restored and converted records are reported.

## 0.0.11 - 2026-12-27

- Added: an update or a delete with `expectedVersion` returns `conflict` when the record changed since it was read.

## 0.0.10 - 2026-12-27

- Internal: the live test is removed. Every test runs against mocked answers.

## 0.0.9 - 2026-12-27

- Internal: coverage has a floor of 90 percent of each kind, and the number of tests is no longer recorded.

## 0.0.8 - 2026-12-27

- Fixed: a custom field of a call that Zoho CRM would drop without an error is refused, with the reason.

## 0.0.7 - 2026-12-27

- Fixed: a rich text field is read in full. It was cut at about 500 characters.
- Fixed: a rich text field is read and written as plain text, not as HTML.

## 0.0.6 - 2026-12-27

- Fixed: converted leads can be read, listed and found.

## 0.0.5 - 2026-12-27

- Fixed: lists of every object work with a real account.
- Fixed: the length of a call is kept as given, to the second.
- Fixed: attendees given by email address are kept, and an update of the attendees replaces them.
- Fixed: an address of any kind is taken as long as the record has a free place.

## 0.0.4 - 2026-12-26

- Internal: the live test keeps its connection for later runs.

## 0.0.3 - 2026-12-26

- Internal: the install test installs exactly what the lock file names.

## 0.0.2 - 2026-12-26

- Fixed: the README gives a command for the live tests that works. `npm run test:live` takes no package name anymore.

## 0.0.1 - 2026-12-24

- Added: the Zoho CRM connector of gimble. It is not yet tested against a real Zoho CRM account.
