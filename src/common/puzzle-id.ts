/** IDs are exact keys in result maps and must fit encoded local filenames. */
export function isValidPuzzleId(value: unknown): value is string {
  return typeof value === 'string'
    && /^[\p{L}\p{N}._-]+$/u.test(value)
    && !['.', '..', '__proto__', 'constructor', 'prototype'].includes(value)
    && new TextEncoder().encode(value).length <= 80;
}
