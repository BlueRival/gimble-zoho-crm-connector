// The version of a record, which is the time of its last change, and the check that a write puts on it. Written from:
// https://www.zoho.com/crm/developer/docs/api/v8/update-records.html (If-Unmodified-Since, and 412 ALREADY_MODIFIED
// when the record changed after that time)
// Seen in an account: a delete takes no notice of that header. The composite call could hold a checked change and the
// delete, but needs a permission of its own. So a delete reads the time of the record first.
import { type CallContext, fail, type HttpRequest, type Outcome } from '@gimble/server/connector';
import { messages } from './classify.js';
import { readMaybe } from './coql.js';
import { entry, invalid, text } from './map/record.js';
import { instantOf, zohoTime } from './map/time.js';
import { OneRow, type Row } from './vendor/record.js';

/** The version of a record, when the answer holds the time of its last change. */
export const versionOf = (row: Row) => entry('version', text(row, 'Modified_Time'));

/** The request, made to fail when the record is newer than the version given. */
export function onlyIf(request: HttpRequest, version: string | undefined): Outcome<HttpRequest> {
  if (version === undefined) return { ok: true, value: request };
  const time = instantOf(version);
  if (time === undefined) return invalid('expectedVersion', 'Give the version of the record as it was read.');
  // Sent again after it was done, the request would find the record newer and report a conflict.
  return { ok: true, value: { ...request, headers: { 'if-unmodified-since': zohoTime(time) }, retrySafe: false } };
}

/**
 * Fails when the record that `read` asks for is not the version given. A change between this and the delete that
 * follows is not noticed.
 */
export async function checkVersion(
  ctx: CallContext,
  read: HttpRequest,
  version: string | undefined,
): Promise<Outcome<void>> {
  if (version === undefined) return { ok: true, value: undefined };
  const time = instantOf(version);
  if (time === undefined) return invalid('expectedVersion', 'Give the version of the record as it was read.');
  const got = await readMaybe(ctx, { ...read, query: { ...read.query, fields: 'Modified_Time' } }, OneRow);
  if (!got.ok) return got;
  if (got.value === undefined) return fail('not_found', messages.missing);
  const now = instantOf(text(got.value.data[0], 'Modified_Time'));
  return now === time ? { ok: true, value: undefined } : fail('conflict', messages.conflict);
}
