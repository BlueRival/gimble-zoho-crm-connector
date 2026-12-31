import { LimitRule } from '@gimble/core/connector';
import { z } from 'zod';
import { API_VERSION } from './api.js';

const Secret = z.string().min(1);
const secret = Secret.exactOptional();

/** The settings of the operator, set once for every account. */
export const Options = z
  .strictObject({
    /**
     * The client id of the operator's server-based client, the same in every data center. With the secret, it gives the
     * sign-in in the browser.
     */
    clientId: z.string().min(1).exactOptional(),
    /**
     * The client secret. Zoho gives a client another secret in each data center unless the operator chose one for all,
     * so this is one secret, or one for each data center whose users may sign in.
     */
    clientSecret: z
      .union([
        Secret,
        z
          .strictObject({
            us: secret,
            eu: secret,
            in: secret,
            au: secret,
            jp: secret,
            cn: secret,
            sa: secret,
            ca: secret,
          })
          .readonly(),
      ])
      .exactOptional(),
    /** The data center where sign-in starts. Zoho sends users of most others on to their own. China needs `cn`. */
    dataCenter: z.enum(['us', 'eu', 'in', 'au', 'jp', 'cn', 'sa', 'ca']).default('us'),
    defaultVersion: z.enum([API_VERSION]).exactOptional(),
    /** The request limits, in place of the connector's own. For accounts on a plan that allows more. */
    limits: z.array(LimitRule).readonly().exactOptional(),
    /** How long one try of a request may take. The default is 30 seconds. */
    timeoutMs: z.number().int().positive().exactOptional(),
  })
  .refine((options) => (options.clientId === undefined) === (options.clientSecret === undefined), {
    path: ['clientSecret'],
    error: 'Give clientId and clientSecret together, or neither.',
  })
  .readonly();
export type Options = z.infer<typeof Options>;
/** What `new ZohoCrm()` takes. */
export type ZohoCrmOptions = z.input<typeof Options>;
