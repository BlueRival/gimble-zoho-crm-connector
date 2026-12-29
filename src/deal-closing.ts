// When Zoho CRM deals came to the stage they are in. The API pages do not say, so this is from calls to a test account
// (.agents/decisions.md): a record read by its id has Stage_Modified_Time, which a list and a query leave empty or
// refuse. The module DealHistory has a row for each stage a deal came to, with the time in Modified_Time, and
// Moved_To__s is empty in the row of the stage the deal is in. A query takes at most 100 ids.
import type { Page } from '@gimble/core';
import type { CallContext, Outcome } from '@gimble/core/connector';
import { select } from './coql.js';
import { outcomeOf } from './map/pipeline.js';
import { text } from './map/record.js';
import { linkedId } from './map/values.js';
import type { StageChoice } from './vendor/pipeline.js';
import type { Row } from './vendor/record.js';

const maxIds = 100;

/** The names of the stages that end a deal. A query may give the stored or the shown one. */
const closingStages = (stages: readonly StageChoice[]): ReadonlySet<string | undefined> =>
  new Set<string | undefined>(
    stages
      .filter(({ forecast_type: forecast }) => outcomeOf(forecast) !== 'open')
      .flatMap(({ actual_value: stored, display_value: shown }) => [stored, shown]),
  );

/** The history rows of the stage that each of these deals is in. */
const current = (ctx: CallContext, ids: readonly string[]) =>
  select(ctx, {
    module: 'DealHistory',
    operation: 'deal.list',
    columns: ['Potential_Name'],
    conditions: [`Potential_Name in (${ids.map((id) => `'${id}'`).join(', ')})`, 'Moved_To__s is null'],
    pageSize: maxIds,
  });

/** The rows of a query, with the time each closed deal came to its stage. */
export const withClosing =
  (stages: readonly StageChoice[]) =>
  async (ctx: CallContext, page: Page<Row>): Promise<Outcome<Page<Row>>> => {
    const closing = closingStages(stages);
    const closed = page.items.filter((row) => closing.has(text(row, 'Stage'))).map(({ id }) => id);
    const times = new Map<string | undefined, Row[string] | undefined>();
    for (let start = 0; start < closed.length; start += maxIds) {
      const got = await current(ctx, closed.slice(start, start + maxIds));
      if (!got.ok) return got;
      for (const row of got.value.items) times.set(linkedId(row['Potential_Name']), row['Modified_Time']);
    }
    const items = page.items.map((row) => ({ ...row, Stage_Modified_Time: times.get(row.id) ?? null }));
    return { ok: true, value: { ...page, items } };
  };
