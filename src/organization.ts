// Zoho CRM accounts as unified organizations. Written from:
// https://www.zoho.com/crm/developer/docs/api/v8/insert-records.html (Account_Name is mandatory)
// https://www.zoho.com/crm/developer/docs/api/v8/search-records.html (a query sees a record at once; search may not)
import type { Organization, OrganizationCreate, OrganizationUpdate, Page, SearchQuery } from '@gimble/core';
import {
  type CallContext,
  fail,
  type FeatureOf,
  normalizeDomain,
  normalizeName,
  type ObjectHandler,
  type Outcome,
} from '@gimble/core/connector';
import { containing, textCondition } from './coql.js';
import { deletedWindowDays, createOnly, readOnly, readWrite, unreadable } from './features.js';
import { accountSent, organizationOf } from './map/organization.js';
import { editOf, recordHandlers } from './records.js';

const handlers = recordHandlers<Organization, OrganizationUpdate>({
  objectType: 'organization',
  module: 'Accounts',
  read: organizationOf,
  sent: accountSent,
});

/** How a search finds its rows, and which of them have the value exactly. */
function matchOf({ field, value }: SearchQuery) {
  if (field === 'name') {
    const name = normalizeName(value);
    return {
      condition: textCondition('Account_Name', value.trim()),
      same: (organization: Organization) => normalizeName(organization.name) === name,
    };
  }
  const domain = normalizeDomain(value);
  return {
    condition: containing('Website', domain),
    same: (organization: Organization) => organization.domain === domain,
  };
}

async function search(ctx: CallContext, query: SearchQuery): Promise<Outcome<Page<Organization>>> {
  if (query.field !== 'name' && query.field !== 'domain') {
    return fail('unsupported', 'This CRM searches organizations by name or domain only.');
  }
  const { condition, same } = matchOf(query);
  if (condition === undefined) return { ok: true, value: { items: [] } };
  const page = await handlers.search(ctx, {
    condition,
    ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
  });
  return page.ok ? { ok: true, value: { ...page.value, items: page.value.items.filter(same) } } : page;
}

export const organizations: ObjectHandler<Organization, OrganizationCreate, OrganizationUpdate> = {
  list: handlers.list,
  get: (ctx, id, { fields }) => handlers.get(ctx, id, fields),
  create: handlers.create,
  update: (ctx, id, edit) => handlers.update(ctx, id, editOf(edit)),
  delete: handlers.remove,
  listDeleted: handlers.listDeleted,
  search,
};

export const organizationFeatures: FeatureOf<'organization'> = {
  types: [{ key: 'company', label: 'Company' }],
  modifiedSince: 'reliable',
  searchFields: ['domain', 'name'],
  searchConsistency: 'immediate',
  customFields: true,
  optimisticConcurrency: true,
  deletion: 'recoverable',
  deletedWindowDays,
  fields: {
    type: createOnly,
    name: { ...readWrite, requiredOnCreate: true, clearable: false },
    domain: { ...readWrite, writtenThrough: 'website' },
    website: readWrite,
    industry: readWrite,
    description: readWrite,
    employeeCount: readWrite,
    annualRevenue: readWrite,
    emails: unreadable,
    status: readOnly,
    phones: readWrite,
    addresses: readWrite,
    parentOrganizationId: readWrite,
    ownerId: { ...readWrite, clearable: false },
  },
};
