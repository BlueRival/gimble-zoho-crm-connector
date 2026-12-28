// Finding contacts and leads by email address, phone number or full name, written from:
// https://www.zoho.com/crm/developer/docs/api/v8/search-records.html (GET /{module}/search?phone=, which looks in every
// phone field; a record written a moment ago can be missing)
// https://www.zoho.com/crm/developer/docs/api/v8/COQL-Overview.html (Full_Name holds the first and the last name)
import type { EmailAddress, FieldDefinition, Page, PhoneNumber, SearchQuery } from '@gimble/server';
import {
  type CallContext,
  fail,
  normalizeEmail,
  normalizeName,
  phoneDigits,
  type Outcome,
} from '@gimble/server/connector';
import { textCondition } from './coql.js';
import { emailFields } from './map/contact.js';
import type { recordHandlers } from './records.js';

interface Person {
  readonly name: string;
  readonly emails: readonly EmailAddress[];
  readonly phones: readonly PhoneNumber[];
}

/** The rows whose email fields hold the address, or nothing when no part of it is safe to send. */
function emailCondition(address: string, has: ReadonlySet<string>): string | undefined {
  const conditions = emailFields
    .filter((key) => key === 'Email' || has.has(key))
    .flatMap((key) => textCondition(key, address) ?? []);
  return conditions.length === 0 ? undefined : conditions.join(' or ');
}

/** How the rows of a search are found, or nothing when no part of the value is safe to send, and which are exact. */
interface Wanted {
  readonly condition: string | undefined;
  readonly same: (person: Person) => boolean;
}

function byName(value: string): Wanted {
  const wanted = normalizeName(value);
  return { condition: textCondition('Full_Name', wanted), same: ({ name }) => normalizeName(name) === wanted };
}

function byEmail(value: string, definitions: readonly FieldDefinition[]): Wanted {
  const email = normalizeEmail(value);
  return {
    condition: emailCondition(email, new Set<string>(definitions.map(({ key }) => key))),
    same: ({ emails }) => emails.some(({ address }) => normalizeEmail(address) === email),
  };
}

/** The search of a module of people. Only exact matches are kept. */
export function personSearch<Unified extends Person, Changes>(
  objectType: 'contact' | 'lead',
  handlers: ReturnType<typeof recordHandlers<Unified, Changes>>,
) {
  return async (ctx: CallContext, { field, value, cursor }: SearchQuery): Promise<Outcome<Page<Unified>>> => {
    const from = cursor === undefined ? {} : { cursor };
    if (field === 'phone') {
      const phone = phoneDigits(value);
      const page = await handlers.byPhone(ctx, { phone: value, ...from });
      return keep(page, ({ phones }) => phones.some(({ number }) => phoneDigits(number) === phone));
    }
    if (field === 'domain') return fail('unsupported', 'This CRM searches people by email, phone or name only.');
    const definitions = await ctx.fields.definitions(objectType);
    if (!definitions.ok) return definitions;
    const { condition, same } = field === 'name' ? byName(value) : byEmail(value, definitions.value);
    if (condition === undefined) return { ok: true, value: { items: [] } };
    return keep(await handlers.search(ctx, { condition, ...from }), same);
  };
}

function keep<T>(page: Outcome<Page<T>>, same: (item: T) => boolean): Outcome<Page<T>> {
  return page.ok ? { ok: true, value: { ...page.value, items: page.value.items.filter(same) } } : page;
}
