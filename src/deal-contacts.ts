// Every contact of a Zoho CRM deal. The API pages describe the main contact only (`Contact_Name`):
// https://www.zoho.com/crm/developer/docs/api/v8/insert-records.html
// The others are the contact roles of the deal. What follows about them is from calls to a test account
// (.agents/decisions.md): GET /Deals/{id}/Contact_Roles gives the contacts of one deal, 200 a page, and 204 when there
// are none. No request gives those of several deals. A deal that is gone answers 400 INVALID_DATA, as does taking off a
// contact that is not on it. A contact that becomes the main one is added to the roles, with an empty role, and stays
// there when another becomes the main one. DELETE /Deals/{id}/Contact_Roles/{contact} takes one off.
import type { Deal, Page, RemoteId } from '@gimble/core';
import { type CallContext, type Classifier, type HttpRequest, type Outcome, parseJson } from '@gimble/core/connector';
import { z } from 'zod';
import { classify, messages } from './classify.js';
import { maybeIn } from './coql.js';
import { nextPage, request } from './records.js';
import { Rows } from './vendor/record.js';

const Missing = z.looseObject({ code: z.literal('INVALID_DATA') });

/** The meaning of an answer about contact roles: refused ids are those of a deal or a contact that is not there. */
const classifyRoles: Classifier = (response) =>
  response.status === 400 && parseJson(response.bodyText, Missing).ok
    ? { kind: 'error', error: { code: 'not_found', message: messages.missing, retryable: false } }
    : classify(response);

const rolesOf = (dealId: RemoteId) => `Deals/${dealId}/Contact_Roles`;

/** The contacts among the roles of a deal. */
export async function contactsOf(
  ctx: CallContext,
  operation: string,
  dealId: RemoteId,
): Promise<Outcome<ReadonlySet<RemoteId>>> {
  const found = new Set<RemoteId>();
  let page: string | undefined = '1';
  while (page !== undefined) {
    const query = { fields: 'Last_Name', page, per_page: '200' };
    const sent: HttpRequest = { ...request(ctx, operation, rolesOf(dealId)), query };
    const got: Outcome<Rows | undefined> = maybeIn(await ctx.http.text(sent, classifyRoles), Rows);
    if (!got.ok) return got;
    const before = found.size;
    for (const { id } of got.value?.data ?? []) found.add(id);
    // A page that adds nothing ends the list, so an account that gives the same page again does not hold it up.
    page = found.size === before ? undefined : nextPage(page, got.value?.info).nextCursor;
  }
  return { ok: true, value: found };
}

/** The deals of a page with every contact, the main one first. A deal deleted meanwhile keeps the main one. */
export async function withContacts(
  ctx: CallContext,
  operation: string,
  page: Page<Deal>,
): Promise<Outcome<Page<Deal>>> {
  const answers = await Promise.all(page.items.map(({ id }) => contactsOf(ctx, operation, id)));
  const items: Deal[] = [];
  for (const [at, deal] of page.items.entries()) {
    const answer = answers[at];
    if (answer?.ok === false && answer.error.code !== 'not_found') return answer;
    const others = answer?.ok === true ? answer.value : [];
    items.push({ ...deal, contactIds: [...new Set([...deal.contactIds, ...others])] });
  }
  return { ok: true, value: { ...page, items } };
}

/**
 * The contacts to make the main one, in turn, so that a deal ends with all of `wanted` and the first as its main one.
 * The ones it has already need no turn.
 */
export function turnsOf(wanted: readonly RemoteId[], held: ReadonlySet<RemoteId> = new Set()): readonly RemoteId[] {
  const [main, ...others] = new Set(wanted);
  return main === undefined ? [] : [...others.filter((id) => !held.has(id)), main];
}

/** Takes the contacts off a deal that are not wanted. */
export async function takeOff(ctx: CallContext, dealId: RemoteId, wanted: readonly RemoteId[]): Promise<Outcome<void>> {
  const held = await contactsOf(ctx, 'deal.update', dealId);
  if (!held.ok) return held;
  for (const id of held.value) {
    if (wanted.includes(id)) continue;
    const sent = { ...request(ctx, 'deal.update', `${rolesOf(dealId)}/${id}`), method: 'DELETE' } as const;
    const done = await ctx.http.text(sent, classifyRoles);
    if (!done.ok && done.error.code !== 'not_found') return done;
  }
  return { ok: true, value: undefined };
}
