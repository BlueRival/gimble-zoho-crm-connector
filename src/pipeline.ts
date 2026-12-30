// Pipelines and their stages can only be read. Written from:
// https://www.zoho.com/crm/developer/docs/api/v8/get-pipelines.html (GET /settings/pipeline?layout_id=: the pipelines
// of one layout, or an empty answer when it has none)
// https://www.zoho.com/crm/developer/docs/api/v8/layouts-meta.html (GET /settings/layouts?module=Deals: every layout)
// Seen in an account on 2026-12-30: the layout every account has is the one with generated_type system, and is not
// always the first of the list. A deal in a pipeline of another layout has to name that layout: a create without it is
// refused, a change without it leaves the deal in a layout that lacks the pipeline, and a conversion of a lead without
// it drops the pipeline. Naming a layout makes its required fields required, so it is named only when needed.
// https://www.zoho.com/crm/developer/docs/api/v8/field-meta.html (GET /settings/fields?module=Deals: the Stage field)
import type { ListQuery, Page, Pipeline, RemoteId } from '@gimble/core';
import { type CallContext, fail, type FeatureOf, type ObjectHandler, type Outcome } from '@gimble/core/connector';
import { messages } from './classify.js';
import { readMaybe } from './coql.js';
import { readOnly } from './features.js';
import { type DealLayout, layoutToName, onlyPipeline, pipelinesOf, stagesIn } from './map/pipeline.js';
import { invalid } from './map/record.js';
import { request } from './records.js';
import { LayoutOfDeal, Layouts, Pipelines, type StageChoice, StageFields } from './vendor/pipeline.js';
import { zohoId } from './vendor/record.js';

const query = { module: 'Deals' } as const;

/** Every stage a deal of the account can be in, whatever its pipeline. */
export async function dealStages(ctx: CallContext, operation: string): Promise<Outcome<readonly StageChoice[]>> {
  const got = await readMaybe(ctx, { ...request(ctx, operation, 'settings/fields'), query }, StageFields);
  if (!got.ok) return got;
  const field = got.value?.fields.find(({ api_name: name }) => name === 'Stage');
  return { ok: true, value: stagesIn(field?.pick_list_values ?? []) };
}

/** Every layout of deals with its pipelines, the standard one first. */
async function dealLayouts(ctx: CallContext, operation: string): Promise<Outcome<readonly DealLayout[]>> {
  const got = await readMaybe(ctx, { ...request(ctx, operation, 'settings/layouts'), query }, Layouts);
  if (!got.ok) return got;
  const layouts: DealLayout[] = [];
  for (const { id, status, generated_type: type } of got.value?.layouts ?? []) {
    const sent = { ...request(ctx, operation, 'settings/pipeline'), query: { layout_id: id } };
    const found = await readMaybe(ctx, sent, Pipelines);
    if (!found.ok) return found;
    const pipelines = found.value?.pipeline ?? [];
    layouts.push({ id, active: status !== 'inactive', standard: type === 'system', pipelines });
  }
  return { ok: true, value: layouts.toSorted((a, b) => Number(b.standard) - Number(a.standard)) };
}

/** Every pipeline of the account, those of layouts not in use included. */
async function everyPipeline(ctx: CallContext, operation: string): Promise<Outcome<readonly Pipeline[]>> {
  const stages = await dealStages(ctx, operation);
  if (!stages.ok) return stages;
  const layouts = await dealLayouts(ctx, operation);
  return layouts.ok ? { ok: true, value: pipelinesOf(layouts.value, stages.value) } : layouts;
}

interface Place {
  readonly pipelineId?: RemoteId;
  readonly stageId?: RemoteId;
}

/** Where a deal goes, with the layout to name when the pipeline is in another one than the deal. */
type Placement = Required<Place> & { readonly layoutId?: string };

const noPipeline = () => invalid('pipelineId', 'There is no such pipeline. Send one from the list of pipelines.');

/** The place given, or the default pipeline and its first open stage for what is left out. */
function chosen(pipelines: readonly Pipeline[], { pipelineId, stageId }: Place): Outcome<Required<Place>> {
  const pipeline = pipelines.find(({ id, isDefault }) => (pipelineId === undefined ? isDefault : id === pipelineId));
  if (pipeline === undefined) {
    if (pipelineId !== undefined) return noPipeline();
    return invalid('pipelineId', 'Name the pipeline of the deal. This account has no default.');
  }
  const stage = stageId ?? pipeline.stages.find(({ outcome }) => outcome === 'open')?.id;
  if (stage === undefined) return invalid('stageId', 'Name the stage of the deal. Its pipeline has no open stage.');
  return { ok: true, value: { pipelineId: pipeline.id, stageId: stage } };
}

/** The layout to name for a pipeline, for a deal in the layout given or, when it is new, in none. */
function named(layouts: readonly DealLayout[], pipelineId: RemoteId, current?: string) {
  const layout = layoutToName(layouts, pipelineId, current);
  return layout === undefined ? noPipeline() : { ok: true as const, value: layout };
}

/** Where a new deal goes. The stages are read only to choose what is left out. */
export async function placeOf(ctx: CallContext, operation: string, place: Place): Promise<Outcome<Placement>> {
  const { pipelineId, stageId } = place;
  const given = pipelineId !== undefined && stageId !== undefined;
  const stages = given ? { ok: true as const, value: [] } : await dealStages(ctx, operation);
  if (!stages.ok) return stages;
  const layouts = await dealLayouts(ctx, operation);
  if (!layouts.ok) return layouts;
  const found = given
    ? { ok: true as const, value: { pipelineId, stageId } }
    : chosen(pipelinesOf(layouts.value, stages.value), place);
  if (!found.ok) return found;
  const layout = named(layouts.value, found.value.pipelineId);
  return layout.ok ? { ok: true, value: { ...found.value, ...layout.value } } : layout;
}

/** The layout to name to move a deal to a pipeline, when that is in another layout than the deal. */
export async function layoutFor(
  ctx: CallContext,
  id: RemoteId,
  pipelineId: RemoteId,
): Promise<Outcome<{ readonly layoutId?: string }>> {
  const operation = 'deal.update';
  if (!zohoId.test(id)) return fail('not_found', messages.missing);
  const sent = { ...request(ctx, operation, `Deals/${id}`), query: { fields: 'Layout' } };
  const deal = await readMaybe(ctx, sent, LayoutOfDeal);
  if (!deal.ok) return deal;
  const layouts = await dealLayouts(ctx, operation);
  if (!layouts.ok) return layouts;
  return named(layouts.value, pipelineId, deal.value?.data[0].Layout?.id);
}

/** The pipeline field to send, which a layout without pipelines does not have. */
export const pipelineSent = (pipelineId: string | undefined) =>
  pipelineId === undefined || pipelineId === onlyPipeline ? {} : { Pipeline: pipelineId };

/** The layout field to send, when a layout has to be named. */
export const layoutSent = (layoutId: string | undefined) =>
  layoutId === undefined ? {} : { Layout: { id: layoutId } };

async function list(ctx: CallContext, { includeArchived }: ListQuery): Promise<Outcome<Page<Pipeline>>> {
  const every = await everyPipeline(ctx, 'pipeline.list');
  if (!every.ok) return every;
  const items = every.value.filter(({ status }) => includeArchived === true || status === 'active');
  return { ok: true, value: { items } };
}

async function get(ctx: CallContext, id: RemoteId): Promise<Outcome<Pipeline>> {
  const every = await everyPipeline(ctx, 'pipeline.get');
  if (!every.ok) return every;
  const found = every.value.find((pipeline) => pipeline.id === id);
  return found === undefined ? fail('not_found', messages.missing) : { ok: true, value: found };
}

export const pipelines: ObjectHandler<Pipeline, never, never> = { list, get };

export const pipelineFeatures: FeatureOf<'pipeline'> = {
  modifiedSince: 'none',
  searchFields: [],
  customFields: false,
  optimisticConcurrency: false,
  fields: { name: readOnly, stages: readOnly, isDefault: readOnly, status: readOnly },
};
