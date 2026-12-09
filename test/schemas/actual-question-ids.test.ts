import { describe, expect, it } from 'vitest';
import config from '../fixtures/valid_config_file.json';
import { backendExamConfigSchema } from '../../src/main/schemas/examConfig.schema';
const fresh = () => structuredClone(config);
describe('actual puzzle ID configuration', () => {
  it.each(['Q999', '0', 'loop.basic', 'Loop', '題目'])('accepts exact ID %s', id => {
    const value = fresh(); value.sections[0].puzzles[0].id = id;
    expect(backendExamConfigSchema.safeParse(value).success).toBe(true);
  });
  it.each(['', ' ', ' a', 'a ', '.', '..', 'a/b', '__proto__', 'toString', 'valueOf', 'hasOwnProperty', 'constructor', 'prototype', 'a'.repeat(81)])('rejects unsafe ID %s', id => {
    const value = fresh(); value.sections[0].puzzles[0].id = id;
    expect(backendExamConfigSchema.safeParse(value).success).toBe(false);
  });
  it('rejects duplicate IDs across sections', () => {
    const value = fresh(); value.sections.push(structuredClone(value.sections[0]));
    expect(backendExamConfigSchema.safeParse(value).success).toBe(false);
  });
});
