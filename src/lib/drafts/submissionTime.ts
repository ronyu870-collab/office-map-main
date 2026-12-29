import { z } from 'zod';

const timestamp = z.iso.datetime({ offset: true });

/** A PostgreSQL timestamptz receipt must identify an actual instant.
 * Date.parse alone accepts calendar overflows and some numeric strings. */
export function isSubmissionTime(value: unknown): value is string {
  return timestamp.safeParse(value).success;
}
