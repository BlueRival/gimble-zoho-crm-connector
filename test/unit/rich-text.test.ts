import { type ConnectorField, TenantSettings } from '@gimble/core/connector';
import { describe, expect, it } from 'vitest';
import { organizations } from '../../src/organization.js';
import { definitionOf } from '../../src/map/fields.js';
import { withFullText } from '../../src/rich-text.js';
import { Field } from '../../src/vendor/field.js';
import { Rows } from '../../src/vendor/record.js';
import { callContext, fakeHttp } from './http.js';

const area = (name: string, type: string) =>
  definitionOf(
    'organization',
    Field.parse({ api_name: name, field_label: name, data_type: 'textarea', textarea: { type } }),
    {},
  );
const rich = (name: string) => area(name, 'rich_text');
const plain = area('Area', 'large');
const settings = TenantSettings.parse({ defaultCurrency: 'EUR' });
const idOf = (at: number) => String(3652397000000649000 + at * 1000);
const rowsOf = (count: number, held: object) =>
  Rows.parse({ data: Array.from({ length: count }, (_, at) => ({ id: idOf(at), ...held })) }).data;
const source = (definitions: readonly ConnectorField[]) => ({
  module: 'Accounts',
  operation: 'organization.list',
  view: { definitions, settings },
});
const none = {
  definitions: async () => ({ ok: true as const, value: [] }),
  settings: async () => ({ ok: true as const, value: settings }),
};

describe('withFullText', () => {
  it('reads the whole text of every row that holds one, however short the start of it is', async () => {
    const { http, sent } = fakeHttp([{ data: [{ id: idOf(0), Story: 'start and the rest' }] }]);
    const rows = [...rowsOf(1, { Story: 'start', Area: 'a' }), ...rowsOf(2, { Story: null }).slice(1)];
    const got = await withFullText(callContext(http, none), source([rich('Story'), plain]), rows);
    expect(got).toEqual({
      ok: true,
      value: [
        { id: idOf(0), Story: 'start and the rest', Area: 'a' },
        { id: idOf(1), Story: null },
      ],
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      url: 'https://www.zohoapis.eu/crm/v8/Accounts/actions/fetch_full_data',
      query: { ids: idOf(0), fields: 'Story' },
    });
  });

  it('asks nothing when no row holds rich text', async () => {
    const { http, sent } = fakeHttp([]);
    await withFullText(callContext(http, none), source([rich('Story'), plain]), rowsOf(2, { Area: 'a' }));
    expect(sent).toEqual([]);
  });

  it('asks for at most 200 records and 8 fields at a time, and joins the answers', async () => {
    const names = Array.from({ length: 9 }, (_, at) => `Story${String(at)}`);
    const held = Object.fromEntries(names.map((name) => [name, 'cut']));
    const whole = [{ data: [{ id: idOf(0), Story0: 'whole' }] }, { data: [{ id: idOf(0), Story8: 'whole' }] }];
    const { http, sent } = fakeHttp([...whole, null, null]);
    const got = await withFullText(callContext(http, none), source(names.map(rich)), rowsOf(201, held));
    expect(sent.map(({ query }) => [query?.['ids']?.split(',').length, query?.['fields']?.split(',').length])).toEqual([
      [200, 8],
      [200, 1],
      [1, 8],
      [1, 1],
    ]);
    expect(got.ok && got.value[0]).toMatchObject({ Story0: 'whole', Story1: 'cut', Story8: 'whole' });
  });
});

it('gives the failure of the lookup in place of a record whose text is cut', async () => {
  const definitions = async () => ({ ok: true as const, value: [rich('Story')] });
  const { http } = fakeHttp([{ data: rowsOf(1, { Account_Name: 'Example Co', Story: 'start' }) }, { data: 'odd' }]);
  const [row] = rowsOf(1, {});
  const got = row && (await organizations.get?.(callContext(http, { ...none, definitions }), row.id, {}));
  expect(got).toMatchObject({ ok: false, error: { code: 'response_invalid' } });
});
