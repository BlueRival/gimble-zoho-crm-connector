// The conversion of a lead, written from:
// https://www.zoho.com/crm/developer/docs/api/v8/convert-lead.html (POST /Leads/{id}/actions/convert: Contacts and
// Accounts name existing records, and are left out for new ones; a deal needs Deal_Name, Closing_Date, Pipeline and
// Stage; assign_to is a user)
// Seen in an account on 2026-12-30: a pipeline of another layout is dropped without a word unless the layout is
// named, and a layout the account does not map to that of the lead is refused.
// Whether a lead converts without an account is not stated, so that is refused.
import type { JsonObject, LeadConvert, LeadConvertResult, RemoteId } from '@gimble/core';
import { type CallContext, fail, type HttpRequest, type Outcome } from '@gimble/core/connector';
import { classifyWrite, messages } from './classify.js';
import { entry, invalid } from './map/record.js';
import { layoutSent, pipelineSent, placeOf } from './pipeline.js';
import { request } from './records.js';
import { Converted } from './vendor/lead.js';
import { zohoId } from './vendor/record.js';

/** The deal to make, or why it cannot be made. */
async function dealPart(ctx: CallContext, { deal }: LeadConvert): Promise<Outcome<JsonObject>> {
  if (deal === undefined) return { ok: true, value: {} };
  const { name, closeDate } = deal;
  if (closeDate === undefined) return invalid('deal.closeDate', 'This CRM needs a close date on the deal.');
  const place = await placeOf(ctx, 'lead.convert', deal);
  if (!place.ok) return place;
  const { pipelineId, stageId, layoutId } = place.value;
  const where = { ...layoutSent(layoutId), ...pipelineSent(pipelineId), Stage: stageId };
  const fields = { Deal_Name: name, Closing_Date: closeDate, ...where };
  return { ok: true, value: { Deals: fields } };
}

/** The id of a record to convert into, or nothing when the vendor makes a new one. */
const existing = (target: LeadConvert['contact'] | LeadConvert['organization']) =>
  target.mode === 'existing' ? { id: target.id } : undefined;

export async function convertLead(
  ctx: CallContext,
  id: RemoteId,
  input: LeadConvert,
): Promise<Outcome<LeadConvertResult>> {
  if (!zohoId.test(id)) return fail('not_found', messages.missing);
  if (input.organization.mode === 'none') {
    return fail('unsupported', 'This CRM converts a lead only with an organization. Create one, or give one.');
  }
  const deal = await dealPart(ctx, input);
  if (!deal.ok) return deal;
  const body = {
    ...entry('Contacts', existing(input.contact)),
    ...entry('Accounts', existing(input.organization)),
    ...deal.value,
    ...entry('assign_to', input.ownerId === undefined ? undefined : { id: input.ownerId }),
  };
  const sent: HttpRequest = {
    ...request(ctx, 'lead.convert', `Leads/${id}/actions/convert`),
    method: 'POST',
    retrySafe: false,
    body: { kind: 'json', value: { data: [body] } },
  };
  const got = await ctx.http.json(sent, Converted, classifyWrite);
  if (!got.ok) return got;
  const { Contacts: contact, Accounts: organization, Deals: made } = got.value.value.data[0].details;
  const value = { contactId: contact.id, ...entry('organizationId', organization?.id), ...entry('dealId', made?.id) };
  return { ok: true, value };
}
