import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { app } from 'electron';

vi.mock('../../src/main/services/logger.service', () => ({ logger: { info: vi.fn(), silly: vi.fn(), error: vi.fn() } }));
vi.mocked(app.getPath).mockReturnValue(os.tmpdir());
const { localProgramStore: store } = await import('../../src/main/services/localProgram.service');
const sourceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-id-test-'));
const source = path.join(sourceDir, 'answer.py');
beforeEach(() => { vi.mocked(app.getPath).mockReturnValue(os.tmpdir()); store.reset(); fs.writeFileSync(source, 'current'); });
afterEach(() => vi.restoreAllMocks());
afterAll(() => { store.deleteTempDir(); fs.rmSync(sourceDir, { recursive: true }); });

describe('stored program identity', () => {
  it('round trips dotted, case-sensitive, Unicode and highest-like IDs independently', () => {
    const ids = ['loop.basic', 'loop.highest', 'Loop', 'loop', '題目', 'Q999', '0'];
    for (const id of ids) {
      fs.writeFileSync(source, `current-${id}`);
      store.addFile(id, 'py', source);
      fs.writeFileSync(source, `highest-${id}`);
      store.saveHighestScoreFile(id, 'py', source);
    }
    for (const preference of ['current', 'highest'] as const) {
      const entries = store.getStoredProgramEntries(preference);
      expect(entries.map(e => e.puzzleId).sort()).toEqual([...ids].sort());
      for (const entry of entries) expect(fs.readFileSync(entry.filePath, 'utf8')).toBe(`${preference}-${entry.puzzleId}`);
      const zip = new AdmZip(store.zipTempDir(preference));
      for (const id of ids) expect(zip.readAsText(`${id}.py`)).toBe(`${preference}-${id}`);
    }
  });
  it('falls back to current only for the exact ID and ignores foreign files', () => {
    const file = store.addFile('loop.basic', 'py', source);
    fs.writeFileSync(path.join(store.getTempDir(), '.DS_Store'), 'ignored');
    expect(store.getFilePathForPuzzle('loop.basic', 'highest')).toBe(file);
    expect(store.getFilePathForPuzzle('loop')).toBeNull();
    expect(store.getStoredProgramEntries('highest')).toEqual([{ puzzleId: 'loop.basic', filePath: file }]);
    expect(store.addFile('loop.basic', 'py', file)).toBe(file);
    const best = store.saveHighestScoreFile('loop.basic', 'py', source);
    expect(store.saveHighestScoreFile('loop.basic', 'py', best)).toBe(best);
  });
  it.each(['', '.', '..', '../outside', 'a/b', '__proto__', 'toString', 'valueOf', 'hasOwnProperty', 'constructor', 'prototype', 'a'.repeat(200)])('rejects unsafe ID %s before touching files', id => {
    expect(() => store.addFile(id, 'py', source)).toThrow();
    expect(store.listFiles()).toEqual([]);
  });
  it('ignores invalid encoded IDs and incomplete hex names', () => {
    for (const name of ['ff.current.py', '61f.current.py', '2e.current.py']) fs.writeFileSync(path.join(store.getTempDir(), name), 'ignored');
    expect(store.getStoredProgramEntries()).toEqual([]);
  });
  it('preserves existing code when replacement copy fails', () => {
    const existing = store.addFile('safe', 'py', source);
    expect(() => store.addFile('safe', 'js', path.join(sourceDir, 'missing'))).toThrow();
    expect(fs.readFileSync(existing, 'utf8')).toBe('current');
    expect(store.getStoredProgramEntries()).toHaveLength(1);
  });
  it('rejects filename and path lengths before copying', () => {
    expect(() => store.addFile('safe', 'x'.repeat(201), source)).toThrow(/length/);
    const original = store.getTempDir();
    (store as unknown as { tempDir: string }).tempDir = original + 'x'.repeat(240);
    try { expect(() => store.addFile('safe', 'py', source)).toThrow(/length/); }
    finally { (store as unknown as { tempDir: string }).tempDir = original; }
  });
  it('reports reset directory creation failure', () => {
    vi.spyOn(fs, 'mkdtempSync').mockImplementationOnce(() => { throw new Error('disk unavailable'); });
    expect(() => store.reset()).not.toThrow();
  });
  it('replaces an extension without retaining an older version of the same answer', () => {
    store.addFile('loop.basic', 'py', source);
    store.addFile('loop.basic', 'js', source);
    const entries = store.getStoredProgramEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0].filePath.endsWith('.js')).toBe(true);
  });
});
