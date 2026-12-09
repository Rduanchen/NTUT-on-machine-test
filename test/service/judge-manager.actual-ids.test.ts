import contract from '../fixtures/actual-question-ids.fixture.json';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { judgeManager } from '../../src/main/services/judge-manager.service';
import { ramStore } from '../../src/main/services/ramStore.service';
import { localProgramStore } from '../../src/main/services/localProgram.service';
import { submitCode, submitScore } from '../../src/main/services/api.service';
import { connectionService } from '../../src/main/services/connection.service';
import { logger } from '../../src/main/services/logger.service';
import * as fs from 'fs';
vi.mock('../../src/main/services/node-judger.service');
vi.mock('../../src/main/services/localProgram.service');
vi.mock('../../src/main/services/api.service');
vi.mock('../../src/main/services/connection.service');
vi.mock('../../src/main/services/logger.service');
vi.mock('fs');
const ids = ['Q2', 'Q1', 'Q999', '0'];
const result = (statusCode: string) => ({ subtasks: [[
  { statusCode, userOutput: 'visible', expectingOutput: 'answer', time: '1' },
  { statusCode, userOutput: 'hidden', expectingOutput: 'answer', time: '2' }
]], totalCases: 2, correctCount: statusCode === 'AC' ? 2 : 0 });
const rule = (passed: boolean) => [{ ruleId: 'rule', passed }];
beforeEach(() => {
  vi.resetAllMocks(); ramStore.clear();
  const puzzles = ids.map((id, i) => ({ id, title: id, multiplier: 0.5,
    subtasks: [{ score: [20, 30, 40, 10][i], visible: [{}], hidden: [{}] }] }));
  ramStore.examConfig = { sections: [
    { id: 's1', maxScore: 25, puzzles: puzzles.slice(0, 2) },
    { id: 's2', maxScore: 45, puzzles: puzzles.slice(2) }
  ] } as any;
  for (const id of ids) {
    ramStore.highestHiddenTestResults[id] = result('AC') as any;
    ramStore.highestTestResults[id] = result('AC') as any;
    ramStore.highestSpecialRuleResults[id] = rule(true);
  }
  for (const id of ids.slice(0, 3)) {
    ramStore.hiddenTestResults[id] = result(id === 'Q1' ? 'WA' : 'AC') as any;
    ramStore.testResults[id] = result(id === 'Q1' ? 'WA' : 'AC') as any;
  }
  ramStore.specialRuleResults['Q999'] = rule(false);
  vi.mocked(submitScore).mockResolvedValue({ success: true });
  vi.mocked(submitCode).mockResolvedValue({ success: true });
  vi.mocked(localProgramStore.hasFiles).mockReturnValue(false);
});
describe('actual ID score uploads', () => {
  it('produces the shared backend and spreadsheet contract without changing score semantics', async () => {
    ramStore.clear(); ramStore.examConfig = contract.config as any;
    for (const [id, result] of Object.entries(contract.submission.puzzleResults)) {
      const convert = (test: { status: string; userOutput: string; expectedOutput: string; time: string }) => ({ statusCode: test.status, userOutput: test.userOutput, expectingOutput: test.expectedOutput, time: test.time });
      ramStore.testResults[id] = { subtasks: result.subtasks.map(s => s.visible.map(convert)) } as any;
      ramStore.hiddenTestResults[id] = { subtasks: result.subtasks.map(s => [...s.visible, ...s.hidden].map(convert)) } as any;
      ramStore.specialRuleResults[id] = result.specialRuleResults;
    }
    await judgeManager.syncResultsInBackground(false);
    expect(submitScore).toHaveBeenCalledWith(contract.submission);
  });
  it.each(['current', 'highest'] as const)('preserves all score semantics for %s', async preference => {
    ramStore.uploadVersionPreference = preference;
    await judgeManager.syncResultsInBackground(false);
    const payload = vi.mocked(submitScore).mock.calls[0][0];
    expect(Object.keys(payload.puzzleResults!).sort()).toEqual([...ids].sort());
    expect(payload).toMatchObject({ score: preference === 'highest' ? 70 : 40,
      puzzleAmount: 4, subtaskAmount: 4, passedPuzzleAmount: preference === 'highest' ? 4 : 2,
      passedSubtaskAmount: preference === 'highest' ? 4 : 2 });
    expect(payload.puzzleResults!.Q2.subtasks[0]).toEqual({
      visible: [{ status: 'AC', userOutput: 'visible', expectedOutput: 'answer', time: '1' }],
      hidden: [{ status: 'AC', userOutput: 'hidden', expectedOutput: 'answer', time: '2' }]
    });
    expect(payload.puzzleResults!.Q999.specialRuleResults).toEqual(rule(preference === 'highest'));
    expect(payload.puzzleResults!['0'].subtasks[0].visible).toHaveLength(preference === 'highest' ? 1 : 0);
    expect(connectionService.clearQueuedScore).toHaveBeenCalled();
  });
  it('serializes empty testcase fields and zero-score subtasks consistently', async () => {
    const puzzle = ramStore.examConfig!.sections[0].puzzles[0];
    puzzle.subtasks = [{ score: 0, visible: [{}, {}], hidden: [{}, {}] }, { visible: [], hidden: [] }] as any;
    ramStore.testResults.Q2 = { subtasks: [[null, {}], []] } as any;
    ramStore.hiddenTestResults.Q2 = { subtasks: [[null, {}, null, {}], [{ statusCode: 'AC' }]] } as any;
    await judgeManager.syncResultsInBackground(false);
    const serialized = vi.mocked(submitScore).mock.calls[0][0].puzzleResults!.Q2;
    expect(serialized.subtasks[0]).toEqual({
      visible: Array(2).fill({ status: 'WA', userOutput: '', expectedOutput: '', time: '0' }),
      hidden: Array(2).fill({ status: 'WA', userOutput: '', expectedOutput: '', time: '0' })
    });
  });
  it('keeps an empty question at zero without counting it as passed', async () => {
    ramStore.examConfig!.sections[0].puzzles[0].subtasks = undefined as any;
    await judgeManager.syncResultsInBackground(false);
    expect(vi.mocked(submitScore).mock.calls[0][0].puzzleResults!.Q2.subtasks).toEqual([]);
  });
  it.each([null, { sections: [] }, { puzzles: [{ id: 'old-flat' }] }])('refuses score and code uploads without a section-based exam', async config => {
    ramStore.examConfig = config as any;
    await judgeManager.syncResultsInBackground(true);
    expect(submitScore).not.toHaveBeenCalled(); expect(submitCode).not.toHaveBeenCalled();
    expect(connectionService.queueScore).not.toHaveBeenCalled();
    expect(ramStore.hiddenTestResults.Q2).toBeDefined();
  });
  it('retains exact complete payload on upload failure', async () => {
    vi.mocked(submitScore).mockResolvedValue({ success: false });
    await judgeManager.syncResultsInBackground(false);
    expect(connectionService.queueScore).toHaveBeenCalledWith(vi.mocked(submitScore).mock.calls[0][0]);
    expect(connectionService.clearQueuedScore).not.toHaveBeenCalled();
  });
  it('uploads identical results after section and question reordering', async () => {
    await judgeManager.syncResultsInBackground(false);
    const before = vi.mocked(submitScore).mock.calls[0][0];
    ramStore.examConfig!.sections.reverse();
    ramStore.examConfig!.sections.forEach(s => s.puzzles.reverse());
    await judgeManager.syncResultsInBackground(false);
    expect(vi.mocked(submitScore).mock.calls[1][0]).toEqual(before);
  });
  it('does not borrow a numeric index result for an unjudged actual ID', async () => {
    ramStore.examConfig!.sections[0].puzzles[0].id = 'loop.basic';
    await judgeManager.syncResultsInBackground(false);
    const payload = vi.mocked(submitScore).mock.calls[0][0];
    expect(payload.puzzleResults!['loop.basic'].subtasks[0]).toEqual({ visible: [], hidden: [] });
  });
  it.each(['', '__proto__', 'toString', 'valueOf', 'hasOwnProperty', 'bad/path', 'a'.repeat(81)])('retains data and refuses invalid configured ID %s', async id => {
    ramStore.examConfig!.sections[0].puzzles[0].id = id;
    await judgeManager.syncResultsInBackground(true);
    expect(submitScore).not.toHaveBeenCalled(); expect(submitCode).not.toHaveBeenCalled();
    expect(ramStore.hiddenTestResults.Q2).toBeDefined(); expect(logger.error).toHaveBeenCalled();
  });
  it('rejects duplicate IDs across sections before any upload', async () => {
    ramStore.examConfig!.sections[1].puzzles[0].id = 'Q2';
    await judgeManager.syncResultsInBackground(true);
    expect(submitScore).not.toHaveBeenCalled(); expect(submitCode).not.toHaveBeenCalled();
  });
  it('uses the chosen code version, exact IDs and language, retaining failed code', async () => {
    ramStore.uploadVersionPreference = 'highest';
    vi.mocked(localProgramStore.hasFiles).mockReturnValue(true);
    vi.mocked(localProgramStore.getStoredProgramEntries).mockReturnValue([
      { puzzleId: 'loop.basic', filePath: '/code/current.py' }, { puzzleId: 'Q999', filePath: '/code/current.cpp' }
    ]);
    vi.mocked(fs.readFileSync).mockReturnValue('answer');
    vi.mocked(submitCode).mockResolvedValueOnce({ success: false }).mockResolvedValueOnce({ success: true });
    await judgeManager.syncResultsInBackground(true);
    expect(localProgramStore.getStoredProgramEntries).toHaveBeenCalledWith('highest');
    expect(submitCode).toHaveBeenNthCalledWith(1, 'answer', 'loop.basic', 'Python');
    expect(submitCode).toHaveBeenNthCalledWith(2, 'answer', 'Q999', 'Cpp');
    expect(connectionService.queueSubmission).toHaveBeenCalledWith({ puzzleId: 'loop.basic', language: 'Python', codeContent: 'answer' });
    expect(connectionService.clearQueuedSubmission).toHaveBeenCalledWith('Q999');
  });
});
