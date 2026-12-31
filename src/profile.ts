// The facts about Zoho CRM that do not depend on the options, from:
// https://www.zoho.com/crm/developer/docs/api/v8/multi-dc.html (the hosts of each data center)
// https://www.zoho.com/crm/developer/docs/api/v8/api-limits.html (concurrent calls per organization by edition, 5 on
// the lowest; at most 10 at once of queries and lead conversions)
import type { LimitRule } from '@gimble/core/connector';

export const displayName = 'Zoho CRM';

export const limits: readonly LimitRule[] = [
  // The lowest edition's limit. The option `limits` replaces it.
  { kind: 'concurrency', scope: 'tenant', limit: 5 },
  {
    kind: 'concurrency',
    scope: 'tenant',
    operations: [
      ...['organization', 'contact', 'lead', 'deal', 'task', 'call', 'meeting'].map((object) => `${object}.list`),
      ...['organization', 'contact', 'lead', 'deal'].map((object) => `${object}.search`),
      'lead.convert',
    ],
    limit: 10,
  },
];
