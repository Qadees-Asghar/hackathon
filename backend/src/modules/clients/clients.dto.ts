import { z } from 'zod';

export const registerClientSchema = z.object({
  body: z.object({
    name: z.string().trim().min(1).max(100),
    priority: z.number().int().min(0).max(1000).default(0),
  }),
});

export type RegisterClientInput = z.infer<typeof registerClientSchema>['body'];
