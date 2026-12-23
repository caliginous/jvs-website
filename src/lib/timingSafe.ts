import { timingSafeEqual as nodeTimingSafeEqual } from 'crypto';

/**
 * Constant-time string comparison for shared secrets / webhook tokens.
 * Returns false for any null/undefined/empty input or for length mismatches.
 */
export function timingSafeEqualStrings(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  if (!a || !b) return false;
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return nodeTimingSafeEqual(ab, bb);
}
