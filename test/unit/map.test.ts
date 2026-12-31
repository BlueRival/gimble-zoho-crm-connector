import {
  OrganizationCreate,
  OrganizationUpdate,
  type FieldDefinition,
  type JsonObject,
  MeetingCreate,
  MeetingUpdate,
  type ObjectType,
  RemoteId,
} from '@gimble/core';
import { type FieldCache, type Outcome, TenantSettings } from '@gimble/core/connector';
import { describe, expect, it } from 'vitest';
import { organizations } from '../../src/organization.js';
import { accountUnified } from '../../src/map/organization.js';
import { definitionOf } from '../../src/map/fields.js';
import { meetingUnified } from '../../src/map/meeting.js';
import { instantOf } from '../../src/map/time.js';
import { meetings } from '../../src/meeting.js';
import { Field } from '../../src/vendor/field.js';
import { callContext, fakeHttp } from './http.js';

const id = RemoteId.parse('3652397000000649013');
const field = (api_name: string, data_type: string, more: object = {}) =>
  Field.parse({ api_name, data_type, field_label: api_name, ...more });
const parts = ['Street', 'City', 'State', 'Code', 'Country'].map((part) => field(`Billing_${part}`, 'text'));
const currencies = ['EUR', 'USD'].map((code) => ({ actual_value: code, display_value: code, type: 'used' }));
const account = [
  field('Account_Name', 'text'),
  field('Annual_Revenue', 'currency'),
  field('Budget', 'currency', { custom_field: true }),
  field('Tags', 'multiselectpicklist', { custom_field: true }),
  field('Note', 'text', { custom_field: true }),
  field('Phone', 'phone'),
  ...parts,
];
const bothPlaces = [
  ...account,
  ...['Street', 'City', 'State', 'Code', 'Country'].map((part) => field(`Shipping_${part}`, 'text')),
];
const several = [...account, field('Currency', 'picklist', { pick_list_values: currencies })];

const cacheOf = (own: readonly Field[]): FieldCache => ({
  definitions: async (objectType: ObjectType): Promise<Outcome<readonly FieldDefinition[]>> => ({
    ok: true,
    value: own.map((each) =>
      objectType === 'meeting'
        ? definitionOf('meeting', each, meetingUnified)
        : definitionOf('organization', each, accountUnified),
    ),
  }),
  settings: async () => ({ ok: true, value: TenantSettings.parse({ defaultCurrency: 'EUR' }) }),
});
const saved = { data: [{ details: { id } }] };
const read = { data: [{ id, Account_Name: 'Example Co' }] };

/** The body a write of an organization sends, or the path of the first problem. */
async function sentFor(changes: object, own: readonly Field[] = account) {
  const { http, sent } = fakeHttp([saved, read]);
  const got = await organizations.update?.(callContext(http, cacheOf(own)), id, {
    changes: OrganizationUpdate.parse(changes),
    options: {},
  });
  if (got?.ok === false) return got.error.issues?.[0]?.path;
  return sent[0]?.body;
}
const body = (record: JsonObject) => ({ kind: 'json', value: { data: [record] } });

describe('amounts', () => {
  it('names the currency of the record in an organization with several', async () => {
    const annualRevenue = { amount: '10', currency: 'USD' };
    expect(await sentFor({ annualRevenue }, several)).toEqual(body({ Annual_Revenue: 10, Currency: 'USD' }));
  });

  it('refuses another currency than the one of an organization that has only one', async () => {
    expect(await sentFor({ annualRevenue: { amount: '10', currency: 'USD' } })).toBe('annualRevenue');
  });

  it.each([
    ['an amount', { annualRevenue: { amount: '10', currency: 'GBP' } }, 'annualRevenue'],
    ['the field Currency', { customFields: { Currency: { type: 'enum', value: 'GBP' } } }, 'customFields.Currency'],
  ])('refuses a currency the organization does not have, in %s', async (_name, changes, path) => {
    expect(await sentFor(changes, several)).toBe(path);
  });

  it('refuses two currencies in one record', async () => {
    const customFields = { Budget: { type: 'money', value: { amount: '5', currency: 'EUR' } } };
    const changes = { annualRevenue: { amount: '10', currency: 'USD' }, customFields };
    expect(await sentFor(changes, several)).toBe('customFields.Budget');
  });
});

describe('fields', () => {
  it('refuses a custom field the account does not have', async () => {
    expect(await sentFor({ customFields: { Gone: { type: 'text', value: 'x' } } })).toBe('customFields.Gone');
  });

  it('empties a custom field that is cleared or written empty', async () => {
    const customFields = {
      Budget: { type: 'clear' },
      Tags: { type: 'multi_enum', value: [] },
      Note: { type: 'text', value: '' },
    };
    expect(await sentFor({ customFields })).toEqual(body({ Budget: null, Tags: null, Note: null }));
  });
});

describe('phones and addresses', () => {
  const billing = { kind: 'billing', line1: '1 Example Street', line2: 'Floor 2', city: 'Berlin' };

  it('keeps the lines of an address in one street', async () => {
    expect(await sentFor({ addresses: [billing] })).toEqual(
      body({
        Billing_Street: '1 Example Street\nFloor 2',
        Billing_City: 'Berlin',
        Billing_State: null,
        Billing_Code: null,
        Billing_Country: null,
      }),
    );
  });

  it('reads the lines of a street, and joins those after the second', async () => {
    const row = { id, Account_Name: 'Example Co', Billing_Street: 'A\n\nB\r\nC\nD', Billing_City: ' ' };
    const { http } = fakeHttp([{ data: [row] }]);
    const got = await organizations.get?.(callContext(http, cacheOf(account)), id, {});
    expect(got?.ok === true && got.value.addresses).toEqual([
      { kind: 'billing', line1: 'A', line2: 'B', line3: 'C D' },
    ]);
  });

  it('puts an address of a kind the record has no place for in the first free place', async () => {
    const sentAs = async (...kinds: readonly string[]) => {
      const addresses = kinds.map((kind, index) => ({ kind, city: `City ${String(index)}` }));
      return JSON.stringify(await sentFor({ addresses }, bothPlaces));
    };
    expect(await sentAs('mailing')).toContain('"Billing_City":"City 0"');
    expect(await sentAs('other', 'billing')).toContain('"Billing_City":"City 1"');
    expect(await sentAs('other', 'billing')).toContain('"Shipping_City":"City 0"');
  });

  it.each([
    ['two addresses of one kind', { addresses: [billing, billing] }, 'addresses'],
    [
      'more addresses than the record keeps',
      { addresses: [billing, { ...billing, kind: 'other' }, { ...billing, kind: 'mailing' }] },
      'addresses',
    ],
    ['a field the account does not have', { addresses: [{ kind: 'shipping', city: 'Berlin' }] }, 'addresses'],
    [
      'a phone of a kind the record does not keep',
      { phones: [{ number: '5', kind: 'home', primary: true }] },
      'phones',
    ],
  ])('refuses %s', async (_, changes, path) => {
    expect(await sentFor(changes)).toBe(path);
  });
});

describe('the times of a meeting', () => {
  const links = [{ objectType: 'contact', id: '3652397000000649020' }];
  const day = '2026-03-02T00:00:00Z';

  it.each([
    ['an all-day start within a day', { startAt: '2026-03-02T09:00:00Z', endAt: '2026-03-03T00:00:00Z' }, 'startAt'],
    ['an all-day end within a day', { startAt: day, endAt: '2026-03-03T09:00:00Z' }, 'endAt'],
    ['an all-day meeting of no days', { startAt: day, endAt: day }, 'endAt'],
  ])('refuses %s', async (_, times, path) => {
    const { http, sent } = fakeHttp([]);
    const input = MeetingCreate.parse({ ...times, allDay: true, links, attendees: [] });
    const got = await meetings.create(callContext(http, cacheOf([])), input);
    expect(got.ok ? 'ok' : got.error.issues?.[0]?.path).toBe(path);
    expect(sent).toEqual([]);
  });

  it('are not written when the meeting cannot be read first', async () => {
    const { http, sent } = fakeHttp([null]);
    const changes = MeetingUpdate.parse({ endAt: '2026-03-05T09:00:00Z' });
    const got = await meetings.update(callContext(http, cacheOf([])), id, { changes, options: {} });
    expect(got.ok ? 'ok' : got.error.code).toBe('not_found');
    expect(sent).toHaveLength(1);
  });

  it('end one day after the start when an all-day meeting has no end', async () => {
    const row = { id, Event_Title: 'Fair', All_day: true, Start_DateTime: '2026-03-02T00:00:00+01:00' };
    const { http } = fakeHttp([{ data: [row] }]);
    const got = await meetings.get(callContext(http, cacheOf([])), id, {});
    expect(got.ok && got.value.endAt).toBe('2026-03-03T00:00:00.000Z');
  });
});

describe('times', () => {
  it('are not read from text that names no moment', () => {
    const times = [undefined, '', 'soon', '2026-02-30', '2026-03-02T25:00:00+01:00'];
    expect(times.map(instantOf)).toEqual(times.map(() => undefined));
  });
});

describe('a new organization', () => {
  it('keeps its domain as its website, and refuses a domain that differs from the website', async () => {
    const { http, sent } = fakeHttp([saved, read]);
    const ctx = callContext(http, cacheOf(account));
    await organizations.create?.(ctx, OrganizationCreate.parse({ name: 'Example Co', domain: 'www.example.test' }));
    expect(sent[0]?.body).toEqual(body({ Account_Name: 'Example Co', Website: 'example.test' }));
    const other = OrganizationCreate.parse({
      name: 'Example Co',
      domain: 'example.test',
      website: 'https://other.test',
    });
    expect(await organizations.create?.(ctx, other)).toMatchObject({ error: { issues: [{ path: 'domain' }] } });
    expect(sent).toHaveLength(2);
  });

  it('leaves out what is empty', async () => {
    const { http, sent } = fakeHttp([saved, read]);
    const input = OrganizationCreate.parse({ name: 'Example Co', addresses: [], phones: [] });
    await organizations.create?.(callContext(http, cacheOf(account)), input);
    expect(sent[0]?.body).toEqual(body({ Account_Name: 'Example Co' }));
  });
});

describe('the definition of a field', () => {
  const of = (name: string, more: object = {}) =>
    definitionOf('organization', field(name, 'picklist', more), accountUnified);
  const pick_list_values = ['-None-', 'Hot'].map((value) => ({
    display_value: value,
    actual_value: value,
    type: 'used',
  }));

  it.each([
    ['made from others', 'Billing_Address', { virtual_field: true }],
    ['the user cannot see', 'Stage_Modified_Time', { visible: false }],
    ['queries refuse without a mark', 'CTI_Entry', {}],
    ['queries answer with a code', 'Record_Status__s', {}],
  ])('is unsupported for one %s, so no query names it', (_, name, more) => {
    expect(of(name, more).type).toBe('unsupported');
  });

  it('offers no option for no choice, and no decimals for a whole number', () => {
    expect(of('Rating', { pick_list_values }).options?.map(({ key }) => key)).toEqual(['Hot']);
    expect(definitionOf('organization', field('Seats', 'integer'), accountUnified).decimals).toBe(0);
  });

  it('marks a rich text field as HTML, and no other', () => {
    const area = (type: string) =>
      definitionOf('organization', field('Story', 'textarea', { textarea: { type } }), accountUnified);
    expect(area('rich_text').html).toBe(true);
    expect(area('large')).not.toHaveProperty('html');
  });
});
