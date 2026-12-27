// The full text of rich text fields. A record and a query give only the start of it, up to about 500 characters:
// https://www.zoho.com/crm/developer/docs/api/v8/get-records.html
// The whole text comes from its own endpoint, for up to 200 records and 8 fields in one call:
// https://www.zoho.com/crm/developer/docs/api/v8/get-rich-text-fields.html (GET /{module}/actions/fetch_full_data)
import type { CallContext, HttpRequest, Outcome } from '@gimble/server/connector';
import { rest } from './api.js';
import { readMaybe } from './coql.js';
import type { View } from './map/record.js';
import { type Row, Rows } from './vendor/record.js';

const maxFields = 8;
const maxRecords = 200;

interface Source {
  readonly module: string;
  readonly operation: string;
  /** The fields that are read. */
  readonly view: View;
}

const inGroups = <T>(items: readonly T[], size: number): readonly (readonly T[])[] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, at) => items.slice(at * size, (at + 1) * size));

/**
 * The rows with the whole text of their rich text fields. Zoho cuts a text at the end of a word, so its length does not
 * tell whether it was cut: every row that holds one is looked up. The endpoint leaves out converted leads and takes no
 * parameter that asks for them, so theirs stay cut. No update can change such a lead.
 */
export async function withFullText(
  ctx: CallContext,
  { module, operation, view }: Source,
  rows: readonly Row[],
): Promise<Outcome<readonly Row[]>> {
  const rich = view.definitions.filter(({ html }) => html === true).map(({ key }) => key);
  const held = rich.filter((key) => rows.some((row) => Boolean(row[key])));
  const ids = rows.filter((row) => held.some((key) => Boolean(row[key]))).map(({ id }) => id);
  const texts = new Map<string, Row>();
  const calls = inGroups(ids, maxRecords).flatMap((some) =>
    inGroups(held, maxFields).map((fields) => ({ ids: some.join(','), fields: fields.join(',') })),
  );
  const url = rest(ctx.credentials, `${module}/actions/fetch_full_data`);
  for (const query of calls) {
    const sent: HttpRequest = { method: 'GET', url, query, operation, retrySafe: true, auth: 'grant' };
    const got = await readMaybe(ctx, sent, Rows);
    if (!got.ok) return got;
    for (const row of got.value?.data ?? []) texts.set(row.id, { ...texts.get(row.id), ...row });
  }
  return { ok: true, value: rows.map((row) => ({ ...row, ...texts.get(row.id) })) };
}
