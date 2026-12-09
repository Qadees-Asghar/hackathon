import { ValueTransformer } from 'typeorm';

/**
 * Postgres `bigint` arrives as a string from the pg driver. Sync cursors stay
 * far below 2^53, so they are exposed as plain numbers in the API.
 */
export const bigintTransformer: ValueTransformer = {
  to: (value?: number | null) => value,
  from: (value?: string | null) => (value === null || value === undefined ? value : Number(value)),
};
