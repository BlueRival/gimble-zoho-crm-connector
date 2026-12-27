// The participants of an event, from:
// https://www.zoho.com/crm/developer/docs/api/v8/insert-records.html
// https://github.com/zoho/zohocrm-typescript-sdk-8.0, core/com/zoho/crm/api/record/participants.ts
import { z } from 'zod';

const Participant = z.looseObject({
  /** `contact`, `lead`, `user` or `email`. */
  type: z.string(),
  /** The id of the record. An email participant has none, and holds its address in `Email`. */
  participant: z.string().nullish(),
  Email: z.string().nullish(),
  name: z.string().nullish(),
  status: z.string().nullish(),
});
export type Participant = z.infer<typeof Participant>;
export const Participants = z.array(Participant);
