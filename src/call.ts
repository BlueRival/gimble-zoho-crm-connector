// Zoho CRM calls as unified calls. Written from:
// https://www.zoho.com/crm/developer/docs/api/v8/insert-records.html (Subject, Call_Type and Call_Start_Time are
// mandatory, and so is Call_Duration for a call in the past)
// https://help.zoho.com/portal/en/community/topic/kaizen-38-calls-api (Call_Type cannot be updated)
// https://www.zoho.com/crm/developer/docs/api/v8/layouts-meta.html (GET /settings/layouts?module=)
import type { Call, CallCreate, CallUpdate, RemoteId } from '@gimble/server';
import type { CallContext, FeatureOf, ObjectHandler, Outcome } from '@gimble/server/connector';
import { classify } from './classify.js';
import { deletedWindowDays, maxLinks, readWrite, unreadable } from './features.js';
import { linkColumns } from './map/activity.js';
import { checkCallFields, filledKeys } from './map/call-fields.js';
import { callColumns, callOf, callSent, type CallWrite, kindOf, needsCurrent } from './map/call.js';
import { recordHandlers, request } from './records.js';
import { Layouts } from './vendor/layout.js';

const handlers = recordHandlers<Call, CallWrite>({
  objectType: 'call',
  module: 'Calls',
  read: callOf,
  sent: callSent,
  columns: [...linkColumns, ...callColumns],
});

/** Refuses a write of a custom field that the vendor would drop. Reads the layouts only when a field is written. */
async function checkFields(ctx: CallContext, operation: string, write: CallWrite): Promise<Outcome<object>> {
  const keys = filledKeys(write.customFields);
  if (keys.length === 0) return { ok: true, value: {} };
  const sent = { ...request(ctx, operation, 'settings/layouts'), query: { module: 'Calls' } };
  const got = await ctx.http.json(sent, Layouts, classify);
  return got.ok ? checkCallFields(keys, kindOf(write), got.value.value) : got;
}

async function update(
  ctx: CallContext,
  id: RemoteId,
  edit: { readonly changes: CallWrite; readonly clear: readonly string[] },
) {
  const checked = await checkFields(ctx, 'call.update', edit.changes);
  return checked.ok ? handlers.update(ctx, id, edit) : checked;
}

export const calls = {
  list: handlers.list,
  get: (ctx, id, { fields }) => handlers.get(ctx, id, fields),
  create: async (ctx, call) => {
    const checked = await checkFields(ctx, 'call.create', call);
    return checked.ok ? handlers.create(ctx, call) : checked;
  },
  update: async (ctx, id, { changes, options }) => {
    const clear = options.clear ?? [];
    if (!needsCurrent(changes)) return handlers.update(ctx, id, { changes, clear });
    const current = await handlers.get(ctx, id, []);
    return current.ok ? update(ctx, id, { changes: { ...changes, current: current.value }, clear }) : current;
  },
  delete: (ctx, id) => handlers.remove(ctx, id),
  listDeleted: handlers.listDeleted,
} satisfies ObjectHandler<Call, CallCreate, CallUpdate>;

const kept = { ...readWrite, clearable: false };
const required = { ...kept, requiredOnCreate: true };

export const callFeatures: FeatureOf<'call'> = {
  modifiedSince: 'reliable',
  searchFields: [],
  customFields: true,
  optimisticConcurrency: false,
  deletion: 'recoverable',
  deletedWindowDays,
  maxLinks,
  fields: {
    subject: required,
    body: readWrite,
    bodyHtml: unreadable,
    ownerId: kept,
    at: required,
    direction: { ...required, writable: 'create_only' },
    durationSeconds: kept,
    outcome: readWrite,
    phone: unreadable,
    // A call that has a contact or a lead must keep one, so an update cannot take every link away.
    links: { ...required, writable: 'create_only' },
  },
};
