// Zoho CRM deals as unified deals. Written from:
// https://www.zoho.com/crm/developer/docs/api/v8/insert-records.html (Deal_Name and Stage are mandatory, and Pipeline
// where the account has pipelines)
// How a deal ends follows from its stage, so every read of deals also reads the stages.
import type { Deal, DealCreate, DealUpdate, FieldKey, Page, RemoteId, SearchQuery } from '@gimble/core';
import {
  type CallContext,
  fail,
  type FeatureOf,
  normalizeName,
  type ObjectHandler,
  type Outcome,
} from '@gimble/core/connector';
import { messages } from './classify.js';
import { textCondition } from './coql.js';
import { withClosing } from './deal-closing.js';
import { contactsOf, takeOff, turnsOf, withContacts } from './deal-contacts.js';
import { deletedWindowDays, readOnly, readWrite } from './features.js';
import { dealOf, dealSent, type DealWrite } from './map/deal.js';
import { dealStages, layoutFor, placeOf } from './pipeline.js';
import { editOf, recordHandlers } from './records.js';
import type { StageChoice } from './vendor/pipeline.js';
import { zohoId } from './vendor/record.js';

type Handler = Required<Pick<ObjectHandler<Deal, DealCreate, DealUpdate>, 'list' | 'get' | 'create' | 'update'>> &
  Pick<ObjectHandler<Deal, DealCreate, DealUpdate>, 'delete' | 'listDeleted' | 'search'>;

const handlersWith = (stages: readonly StageChoice[]) =>
  recordHandlers<Deal, DealWrite>({
    objectType: 'deal',
    module: 'Deals',
    read: (record, view) => dealOf(record, view, stages),
    sent: dealSent,
    complete: withClosing(stages),
  });
/** The handlers of what needs no stages. */
const { save, remove, listDeleted } = handlersWith([]);

const list: Handler['list'] = async (ctx, query) => {
  const stages = await dealStages(ctx, 'deal.list');
  if (!stages.ok) return stages;
  const page = await handlersWith(stages.value).list(ctx, query);
  return page.ok ? withContacts(ctx, 'deal.list', page.value) : page;
};

async function search(ctx: CallContext, { field, value, cursor }: SearchQuery): Promise<Outcome<Page<Deal>>> {
  if (field !== 'name') return fail('unsupported', 'This CRM searches deals by name only.');
  const name = normalizeName(value);
  const condition = textCondition('Deal_Name', name);
  if (condition === undefined) return { ok: true, value: { items: [] } };
  const stages = await dealStages(ctx, 'deal.search');
  if (!stages.ok) return stages;
  const found = handlersWith(stages.value).search;
  const page = await found(ctx, { condition, ...(cursor === undefined ? {} : { cursor }) });
  if (!page.ok) return page;
  const items = page.value.items.filter((deal) => normalizeName(deal.name) === name);
  return withContacts(ctx, 'deal.search', { ...page.value, items });
}

async function read(ctx: CallContext, id: RemoteId, fields?: readonly FieldKey[]): Promise<Outcome<Deal>> {
  const stages = await dealStages(ctx, 'deal.get');
  if (!stages.ok) return stages;
  const deal = await handlersWith(stages.value).get(ctx, id, fields);
  if (!deal.ok) return deal;
  const whole = await withContacts(ctx, 'deal.get', { items: [deal.value] });
  return whole.ok ? { ok: true, value: whole.value.items[0] ?? deal.value } : whole;
}

/** Makes each of these the main contact of a deal, in turn. */
async function takeTurns(ctx: CallContext, id: RemoteId, contacts: readonly RemoteId[]): Promise<Outcome<void>> {
  for (const contact of contacts) {
    const saved = await save(ctx, { changes: { contactIds: [contact] }, clear: [], id });
    if (!saved.ok) return saved;
  }
  return { ok: true, value: undefined };
}

const create: Handler['create'] = async (ctx, input) => {
  const place = await placeOf(ctx, 'deal.create', input);
  if (!place.ok) return place;
  const turns = turnsOf(input.contactIds ?? []);
  const changes = { ...input, ...place.value, contactIds: turns.slice(0, 1) };
  const saved = await save(ctx, { changes, clear: [] });
  if (!saved.ok) return saved;
  const linked = await takeTurns(ctx, saved.value, turns.slice(1));
  if (linked.ok) return read(ctx, saved.value);
  return { ...linked, error: { ...linked.error, partial: [{ objectType: 'deal', id: saved.value }] } };
};

/** Changes a deal so that it has exactly these contacts. The first request carries the other changes. */
async function saveWithContacts(
  ctx: CallContext,
  edit: ReturnType<typeof editOf<DealWrite>> & { readonly id: RemoteId },
  wanted: readonly RemoteId[],
): Promise<Outcome<RemoteId>> {
  const held = await contactsOf(ctx, 'deal.update', edit.id);
  if (!held.ok) return held;
  const turns = turnsOf(wanted, held.value);
  const saved = await save(ctx, { ...edit, changes: { ...edit.changes, contactIds: turns.slice(0, 1) } });
  if (!saved.ok) return saved;
  const linked = await takeTurns(ctx, edit.id, turns.slice(1));
  if (!linked.ok) return linked;
  const left = await takeOff(ctx, edit.id, wanted);
  return left.ok ? saved : left;
}

const update: Handler['update'] = async (ctx, id, edit) => {
  if (!zohoId.test(id)) return fail('not_found', messages.missing);
  const { pipelineId, contactIds } = edit.changes;
  const layout = pipelineId === undefined ? { ok: true as const, value: {} } : await layoutFor(ctx, id, pipelineId);
  if (!layout.ok) return layout;
  const whole = { ...editOf(edit), changes: { ...edit.changes, ...layout.value }, id };
  const wanted = whole.clear.includes('contactIds') ? [] : contactIds;
  const saved = wanted === undefined ? await save(ctx, whole) : await saveWithContacts(ctx, whole, wanted);
  return saved.ok ? read(ctx, saved.value) : saved;
};

export const deals: Handler = {
  list,
  get: (ctx, id, { fields }) => read(ctx, id, fields),
  create,
  update,
  delete: remove,
  listDeleted,
  search,
};

const kept = { ...readWrite, clearable: false };

export const dealFeatures: FeatureOf<'deal'> = {
  modifiedSince: 'reliable',
  searchFields: ['name'],
  searchConsistency: 'immediate',
  customFields: true,
  optimisticConcurrency: true,
  deletion: 'recoverable',
  deletedWindowDays,
  fields: {
    name: { ...kept, requiredOnCreate: true },
    amount: readWrite,
    probability: readWrite,
    closeDate: readWrite,
    lostReason: readWrite,
    organizationId: readWrite,
    ownerId: kept,
    source: readWrite,
    pipelineId: kept,
    stageId: kept,
    outcome: readOnly,
    closedAt: readOnly,
    contactIds: readWrite,
    status: readOnly,
  },
};
