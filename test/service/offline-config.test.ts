import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import delivery from '../fixtures/paper-delivery.fixture.json';
import {
  backendExamConfigSchema,
  examConfigPayloadSchema,
  examConfigSecretSchema,
  mergeExamConfig
} from '../../src/main/schemas/examConfig.schema';
import { prepareOfflineBundle } from '../../src/main/services/offline-bundle.service';
import { cryptoService } from '../../src/main/services/crypto.service';

const source = JSON.parse(
  readFileSync(resolve(__dirname, '../fixtures/valid_config_file.json'), 'utf-8')
);

describe('backend config.json import', () => {
  it('applies the defaults captured in the backend wire contract', () => {
    expect(backendExamConfigSchema.parse(source)).toEqual(delivery.config);
  });

  it.each([
    ['missing sections', { ...source, sections: undefined }],
    ['empty start password', { ...source, environmentVariables: { startPassword: '' } }],
    ['invalid IP', { ...source, accessibleUsers: [{ id: '1', name: 'Student', ip: 'invalid' }] }]
  ])('rejects %s according to the import contract', (_name, value) => {
    expect(backendExamConfigSchema.safeParse(value).success).toBe(false);
  });

  it('opens a captured backend paper with the configured password', () => {
    const payload = examConfigPayloadSchema.parse(delivery.payload);
    const key = cryptoService.unwrapExamKey(payload.meta.wrappedExamKey, delivery.config.environmentVariables.startPassword);
    const secret = examConfigSecretSchema.parse(cryptoService.decryptExamPaper(payload.cipher, key));
    const merged = mergeExamConfig(payload.meta, secret);
    expect(merged.sections?.flatMap(section => section.puzzles).map(puzzle => ({ id: puzzle.id, title: puzzle.title, subtasks: puzzle.subtasks }))).toEqual(
      delivery.config.sections.flatMap(section => section.puzzles).map(puzzle => ({ id: puzzle.id, title: puzzle.title, subtasks: puzzle.subtasks }))
    );
  });

  it('seals the plain config and opens it with its start password', () => {
    const parsed = backendExamConfigSchema.parse(source);
    const bundle = prepareOfflineBundle(parsed);
    expect(examConfigPayloadSchema.safeParse(bundle).success).toBe(true);

    const examKey = cryptoService.unwrapExamKey(
      bundle.meta.wrappedExamKey,
      parsed.environmentVariables.startPassword
    );
    const secret = examConfigSecretSchema.parse(
      cryptoService.decryptExamPaper(bundle.cipher, examKey)
    );
    const merged = mergeExamConfig(bundle.meta, secret);

    expect(merged.sections?.[0].puzzles[0].title).toBe(parsed.sections[0].puzzles[0].title);
    expect(merged.sections?.[0].puzzles[0].subtasks).toEqual(parsed.sections[0].puzzles[0].subtasks);
  });
});
