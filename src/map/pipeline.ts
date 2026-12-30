// Zoho CRM pipelines and stages to unified pipelines, written from:
// https://www.zoho.com/crm/developer/docs/api/v8/get-pipelines.html (maps: the stages, with sequence_number and
// forecast_type)
// A deal holds its pipeline and its stage by name, so those names are the ids.
import { Decimal, Pipeline, RemoteId, type StageOutcome } from '@gimble/core';
import type { StageChoice, ZohoPipeline } from '../vendor/pipeline.js';
import { entry } from './record.js';

/** The id of the one pipeline of an account that has no pipelines. */
export const onlyPipeline = RemoteId.parse('default');

const outcomes = new Map<string, StageOutcome>([
  ['Closed Won', 'won'],
  ['Closed Lost', 'lost'],
]);
export const outcomeOf = (forecast: string | null | undefined): StageOutcome => outcomes.get(forecast ?? '') ?? 'open';

/** The stages of the account. The choice for no stage is not one. */
export const stagesIn = (choices: readonly StageChoice[]) =>
  choices.filter(({ actual_value: key }) => key !== '-None-');

type AnyStage = Pick<StageChoice, 'actual_value' | 'display_value' | 'forecast_type' | 'type'>;

const stageOf = (stage: AnyStage, order: number, choices: readonly StageChoice[]) => {
  const known = choices.find(({ actual_value: key }) => key === stage.actual_value);
  return {
    id: stage.actual_value,
    name: stage.display_value,
    order,
    outcome: outcomeOf(stage.forecast_type),
    ...entry('probability', Decimal.safeParse(String(known?.probability)).data),
    status: stage.type === 'unused' ? 'archived' : 'active',
  };
};

/** One layout of deals, with its pipelines. A layout may have none. */
export interface DealLayout {
  readonly id: string;
  /** Whether it is in use. */
  readonly active: boolean;
  /** Whether a new deal that names no layout goes there. */
  readonly standard: boolean;
  readonly pipelines: readonly ZohoPipeline[];
}

/** The one pipeline of a layout without pipelines: every stage in its order. */
const singlePipeline = (choices: readonly StageChoice[], active: boolean): Pipeline =>
  Pipeline.parse({
    id: onlyPipeline,
    name: 'Deal stages',
    stages: choices.map((stage, order) => stageOf(stage, order, choices)),
    isDefault: true,
    status: active ? 'active' : 'archived',
  });

/** The pipelines of one layout, each marked as the default or not of that layout. */
function pipelinesIn({ pipelines, active }: DealLayout, choices: readonly StageChoice[]): readonly Pipeline[] {
  if (pipelines.length === 0) return [singlePipeline(choices, active)];
  return pipelines.map((pipeline) => {
    const stages = pipeline.maps.toSorted((a, b) => a.sequence_number - b.sequence_number);
    return Pipeline.parse({
      id: pipeline.actual_value,
      name: pipeline.display_value,
      stages: stages.map((stage, order) => stageOf(stage, order, choices)),
      isDefault: pipeline.default === true,
      status: active ? 'active' : 'archived',
    });
  });
}

/** Every pipeline once, the first default one of a layout in use being the default. The standard layout comes first. */
export function pipelinesOf(layouts: readonly DealLayout[], choices: readonly StageChoice[]): readonly Pipeline[] {
  if (layouts.length === 0) return [singlePipeline(choices, true)];
  const placed = layouts.flatMap((layout) => pipelinesIn(layout, choices));
  const standard = placed.find(({ status, isDefault }) => status === 'active' && isDefault);
  const byId = new Map<string, Pipeline>();
  for (const each of placed) {
    const before = byId.get(each.id);
    if (before === undefined || (before.status === 'archived' && each.status === 'active')) {
      byId.set(each.id, { ...each, isDefault: each === standard });
    }
  }
  return [...byId.values()];
}

const holds = ({ pipelines }: DealLayout, pipelineId: string) =>
  pipelineId === onlyPipeline ? pipelines.length === 0 : pipelines.some(({ actual_value: key }) => key === pipelineId);

/**
 * The layout a write has to name to put a deal in a pipeline, or none when the pipeline is in the layout the deal is in
 * or gets by itself. Nothing at all when no layout has the pipeline.
 */
export function layoutToName(
  layouts: readonly DealLayout[],
  pipelineId: string,
  current: string | undefined,
): { readonly layoutId?: string } | undefined {
  const holding = layouts.filter((layout) => holds(layout, pipelineId));
  if (holding.some(({ id, standard }) => (current === undefined ? standard : id === current))) return {};
  const layout = holding.find(({ active }) => active) ?? holding[0];
  return layout === undefined ? undefined : { layoutId: layout.id };
}
