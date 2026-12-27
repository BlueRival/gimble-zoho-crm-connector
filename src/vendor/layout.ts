// The shape of the layouts of a module, from:
// https://www.zoho.com/crm/developer/docs/api/v8/layouts-meta.html (GET /settings/layouts?module=)
import { z } from 'zod';

const Section = z.looseObject({
  api_name: z.string(),
  fields: z.array(z.looseObject({ api_name: z.string() })).nullish(),
});
export const Layouts = z.looseObject({
  layouts: z.array(z.looseObject({ sections: z.array(Section).nullish() })),
});
export type Layouts = z.infer<typeof Layouts>;
