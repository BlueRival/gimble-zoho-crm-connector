// Zoho CRM notes as unified notes. Written from:
// https://www.zoho.com/crm/developer/docs/api/v8/get-notes.html (GET /Notes with fields, page and per_page up to 200,
// for administrators only; GET /Notes/{id})
// https://www.zoho.com/crm/developer/docs/api/v8/create-notes.html (Parent_Id with the module and the id of the record;
// Note_Content is mandatory), update-notes.html (PUT /Notes/{id}) and delete-notes.html (DELETE /Notes/{id})
// Deleted notes are not listed, and the pages do not say that a deleted note can be brought back.
import type { ListQuery, Note, NoteCreate, NoteUpdate, Page, RemoteId } from '@gimble/server';
import {
  type CallContext,
  fail,
  type FeatureOf,
  type HttpRequest,
  type ObjectHandler,
  type Outcome,
} from '@gimble/server/connector';
import { classifyWrite, messages } from './classify.js';
import { readMaybe } from './coql.js';
import { maxLinks, readOnly, readWrite, unreadable } from './features.js';
import { noteOf, noteSent } from './map/note.js';
import { badPage, editOf, nextPage, pageNumber, request } from './records.js';
import { OneRow, Rows, Written, type Row, zohoId } from './vendor/record.js';
import { checkVersion, onlyIf, versionOf } from './version.js';

const fields = 'Note_Title,Note_Content,Owner,Parent_Id,Created_Time,Modified_Time';
const notFound = () => fail('not_found', messages.missing);

const noteFrom = (row: Row): Note => ({ ...noteOf(row), ...versionOf(row) });

async function list(ctx: CallContext, { cursor = '1', pageSize = 200 }: ListQuery): Promise<Outcome<Page<Note>>> {
  if (!pageNumber.test(cursor)) return badPage();
  const query = { fields, page: cursor, per_page: String(pageSize) };
  const got = await readMaybe(ctx, { ...request(ctx, 'note.list', 'Notes'), query }, Rows);
  if (!got.ok) return got;
  if (got.value === undefined) return { ok: true, value: { items: [] } };
  return { ok: true, value: { items: got.value.data.map(noteFrom), ...nextPage(cursor, got.value.info) } };
}

async function get(ctx: CallContext, id: RemoteId): Promise<Outcome<Note>> {
  if (!zohoId.test(id)) return notFound();
  const got = await readMaybe(ctx, { ...request(ctx, 'note.get', `Notes/${id}`), query: { fields } }, OneRow);
  if (!got.ok) return got;
  return got.value === undefined ? notFound() : { ok: true, value: noteFrom(got.value.data[0]) };
}

interface Edit {
  readonly changes: NoteUpdate;
  readonly clear: readonly string[];
  readonly expectedVersion?: string | undefined;
}

/** Creates or changes a note, then reads it back. */
async function write(ctx: CallContext, target: HttpRequest, edit: Edit): Promise<Outcome<Note>> {
  const body = noteSent(edit.changes, edit.clear);
  if (!body.ok) return body;
  const sent = onlyIf({ ...target, body: { kind: 'json', value: { data: [body.value] } } }, edit.expectedVersion);
  if (!sent.ok) return sent;
  const got = await ctx.http.json(sent.value, Written, classifyWrite);
  return got.ok ? get(ctx, got.value.value.data[0].details.id) : got;
}

export const notes = {
  list,
  get: (ctx: CallContext, id: RemoteId) => get(ctx, id),
  create: (ctx: CallContext, changes: NoteCreate) => {
    const target = { ...request(ctx, 'note.create', 'Notes'), method: 'POST', retrySafe: false } as const;
    return write(ctx, target, { changes, clear: [] });
  },
  update: async (ctx, id, edit) => {
    if (!zohoId.test(id)) return notFound();
    const target = { ...request(ctx, 'note.update', `Notes/${id}`), method: 'PUT' } as const;
    return write(ctx, target, editOf(edit));
  },
  delete: async (ctx, id, { expectedVersion }) => {
    if (!zohoId.test(id)) return notFound();
    const one = request(ctx, 'note.delete', `Notes/${id}`);
    const same = await checkVersion(ctx, one, expectedVersion);
    if (!same.ok) return same;
    const done = await ctx.http.text({ ...one, method: 'DELETE' }, classifyWrite);
    return done.ok ? { ok: true, value: undefined } : done;
  },
} satisfies ObjectHandler<Note, NoteCreate, NoteUpdate>;

/** What notes support. A note is on one record, which cannot change, and belongs to the user who made it. */
export const noteFeatures: FeatureOf<'note'> = {
  modifiedSince: 'none',
  searchFields: [],
  customFields: false,
  optimisticConcurrency: true,
  deletion: 'permanent',
  maxLinks,
  fields: {
    subject: readWrite,
    body: { ...readWrite, requiredOnCreate: true, clearable: false },
    bodyHtml: unreadable,
    ownerId: readOnly,
    links: { readable: true, writable: 'create_only', requiredOnCreate: true, clearable: false },
  },
};
