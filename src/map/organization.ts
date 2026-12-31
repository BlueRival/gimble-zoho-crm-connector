// How Zoho CRM accounts become unified organizations and back, written from:
// https://github.com/zoho/zohocrm-typescript-sdk-8.0, core/com/zoho/crm/api/record/field.ts (the fields of Accounts)
// https://www.zoho.com/crm/developer/docs/api/v8/insert-records.html (lookups are objects with an id)
import { Organization, type OrganizationUpdate, Decimal, type JsonObject } from '@gimble/core';
import { domainToWebsite, normalizeDomain, type Outcome } from '@gimble/core/connector';
import type { Row } from '../vendor/record.js';
import type { UnifiedFields } from './fields.js';
import { addressesOf, addressesSent, partsOf, phonesOf, phonesSent, type Points, pointsUnified } from './points.js';
import {
  choice,
  clearedSent,
  currencyOf,
  currencySent,
  customSent,
  entry,
  joinParts,
  numberAt,
  readCustom,
  text,
  type View,
} from './record.js';
import { instantOf } from './time.js';
import { linkedId } from './values.js';

const points: Points = {
  noun: 'an organization',
  phones: { work: 'Phone', fax: 'Fax' },
  addresses: { billing: partsOf('Billing', 'Code'), shipping: partsOf('Shipping', 'Code') },
};

export const accountUnified: UnifiedFields = {
  id: 'id',
  Created_Time: 'createdAt',
  Modified_Time: 'updatedAt',
  Account_Name: 'name',
  Website: 'website',
  Industry: 'industry',
  Description: 'description',
  Employees: 'employeeCount',
  Annual_Revenue: 'annualRevenue',
  Parent_Account: 'parentOrganizationId',
  Owner: 'ownerId',
  ...pointsUnified(points),
};

function figuresOf(record: Row, view: View) {
  const employees = numberAt(record, 'Employees');
  const revenue = Decimal.safeParse(String(numberAt(record, 'Annual_Revenue')));
  const whole = employees !== undefined && Number.isInteger(employees) && employees >= 0;
  const amount = revenue.success
    ? { amount: revenue.data, ...entry('currency', currencyOf(record, view.settings)) }
    : undefined;
  return { ...entry('employeeCount', whole ? employees : undefined), ...entry('annualRevenue', amount) };
}

/** The unified organization of an account. Accounts have no status, so every one is active. */
export function organizationOf(record: Row, view: View): Organization {
  const website = text(record, 'Website');
  return Organization.parse({
    type: 'company',
    id: record.id,
    ...entry('createdAt', instantOf(text(record, 'Created_Time'))),
    ...entry('updatedAt', instantOf(text(record, 'Modified_Time'))),
    customFields: readCustom(record, view),
    name: text(record, 'Account_Name') ?? record.id,
    ...entry('website', website),
    ...entry('domain', website === undefined ? undefined : normalizeDomain(website)),
    ...entry('industry', choice(record, 'Industry', view)),
    ...entry('description', text(record, 'Description')),
    ...figuresOf(record, view),
    ...entry('parentOrganizationId', linkedId(record['Parent_Account'])),
    ...entry('ownerId', linkedId(record['Owner'])),
    emails: [],
    phones: phonesOf(record, points.phones),
    addresses: addressesOf(record, points.addresses),
    status: 'active',
  });
}

/** The account fields to send for a create or an update of an organization. The fields to clear are emptied first. */
export function accountSent(given: OrganizationUpdate, view: View, emptied: readonly string[]): Outcome<JsonObject> {
  const written = domainToWebsite({ changes: given, clear: emptied });
  if (!written.ok) return written;
  const { changes, clear } = written.value;
  const { annualRevenue, parentOrganizationId, ownerId } = changes;
  const plain = {
    ...entry('Account_Name', changes.name),
    ...entry('Website', changes.website),
    ...entry('Industry', changes.industry),
    ...entry('Description', changes.description),
    ...entry('Employees', changes.employeeCount),
    ...entry('Annual_Revenue', annualRevenue === undefined ? undefined : Number(annualRevenue.amount)),
    ...entry('Parent_Account', parentOrganizationId === undefined ? undefined : { id: parentOrganizationId }),
    ...entry('Owner', ownerId === undefined ? undefined : { id: ownerId }),
  };
  return joinParts([
    { ok: true, value: clearedSent(accountUnified, clear, view) },
    { ok: true, value: plain },
    phonesSent(changes.phones, points, view),
    addressesSent(changes.addresses, points, view),
    customSent(changes.customFields, view),
    currencySent(view, [['annualRevenue', annualRevenue?.currency]], changes.customFields),
  ]);
}
