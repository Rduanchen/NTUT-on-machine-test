/**
 * Shared types for main and renderer processes
 */

// ─── Exam Config Types ──────────────────────────────────────────────

export interface TestCase {
  input: string;
  output: string;
}

export interface Subtask {
  title: string;
  score?: number;
  visible: TestCase[];
  hidden: TestCase[];
}

/**
 * The global exam phase, held by the backend and mirrored here.
 *
 * Five values with disjoint meanings. The retired `NOT_STARTED` carried two of
 * them at once — "initialised, registration open" and "registration closed,
 * login open" — which is why device registration used to stay open through the
 * window students walk into the room during.
 */
/**
 * The wire shapes of the split exam paper.
 *
 * Declared here rather than imported from the main process: the renderer's
 * tsconfig does not include `main/`, and that boundary is worth keeping. The
 * main-process zod schemas produce structurally identical types, and the
 * contract fixture is what checks the two stay in step.
 */
export interface EncryptedEnvelope {
  iv: string;
  ciphertext: string;
  tag: string;
}

export interface WrappedExamKeyShape extends EncryptedEnvelope {
  salt: string;
}

/** Only what a machine may hold before the exam starts. */
export interface ExamConfigMetaShape {
  testTitle: string;
  description: string;
  accessibleUsers: AccessableUser[];
  judgerSettings: {
    timeLimit: number;
    memoryLimit: number;
    compareMode?: 'strict' | 'loose';
    compileTimeout?: number;
    compileMemoryLimit?: number;
    maxConcurrentJobs?: number;
    maxSystemRetries?: number;
  };
  submitGraceSeconds?: number;
  sections: Array<{
    id: string;
    title: string;
    description?: string;
    maxScore: number;
    puzzles: Array<{
      id: string;
      language: SupportedLanguage;
      timeLimit?: number;
      memoryLimit?: number;
    }>;
  }>;
  wrappedExamKey: WrappedExamKeyShape;
}

export type ExamState =
  | 'UNINITIALIZED'
  | 'INITIALIZED'
  | 'SETUP_FINISHED'
  | 'IN_PROGRESS'
  | 'FINISHED';

export type SupportedLanguage = 'C' | 'Cpp' | 'Python' | 'JavaScript' | 'Java';

export interface Puzzle {
  id: string;
  title: string;
  score?: number;
  multiplier?: number;
  language: SupportedLanguage;
  timeLimit?: number;
  memoryLimit?: number;
  subtasks: Subtask[];
  specialRules?: SpecialRule[];
}

export type RuleConstraint = 'MUST_HAVE' | 'MUST_NOT_HAVE';
export type PythonFeature =
  | 'IF' | 'FOR' | 'WHILE' | 'FUNCTION' | 'NESTED_LOOP' | 'RECURSION'
  | 'LAMBDA' | 'LIST' | 'DICT' | 'SET' | 'SORT' | 'SORTED';

export interface SpecialRule {
  id: string;
  type: 'regex' | 'use' | 'composite' | 'nestedLoop' | 'pythonFeature';
  constraint: RuleConstraint;
  message: string;
  severity?: 'info' | 'warn';
  params: unknown;
}

export interface SpecialRuleResultRecord {
  ruleId: string;
  passed: boolean;
  message: string;
  reason?: string;
  checkedAt: string; // ISO
}

export interface AccessableUser {
  id: string;
  name: string;
  ip?: string;
}

export interface JudgerSettings {
  timeLimit: number;
  memoryLimit: number;
  compareMode?: 'strict' | 'loose';
}

export interface Section {
  id: string;
  title: string;
  description?: string;
  maxScore: number;
  puzzles: Puzzle[];
}

export interface ExamConfig {
  testTitle: string;
  description: string;
  judgerSettings: JudgerSettings;
  accessibleUsers: AccessableUser[];
  globalSpecialRules?: SpecialRule[];
  sections: Section[];
  puzzles?: Puzzle[]; // legacy/optional flat list
}

// ─── Notification & Messaging Types ───────────────────────────────

export interface ServerMessage {
  id: number;
  type: string;
  message: string;
  createdAt: string;
  namespace?: string;
}

export type SocketConnectionStatus = 'connecting' | 'connected' | 'disconnected' | 'reconnecting';

// ─── Pre-Settings Types ─────────────────────────────────────────────

export interface PreSettings {
  testTitle: string;
  description: string;
  remoteHost?: string;
}

// ─── Student & Auth Types ───────────────────────────────────────────

export interface StudentInformation {
  id: string;
  name: string;
}

export interface RegisterUserCryptoPayload {
  studentID: string;
  aesKey: string;
  userSessionID: string;
  ipAddress: string;
}

export interface UserAccessTokenPayload {
  studentID: string;
  timestamp: number;
  userSessionID: string;
  randomString: string;
}

// ─── RAM Store Types ────────────────────────────────────────────────

export interface CryptoState {
  aesKeyHex: string;
  userSessionID: string;
  rsaPublicKey: string;
}

export type EnvironmentCheckStatus = 'IDLE' | 'RUNNING' | 'PASSED' | 'FAILED';
export type EnvironmentLanguageCheckStatus = 'pending' | 'running' | 'passed' | 'failed';
export type EnvironmentResultStatus = 'passed' | 'failed';
export type EnvironmentDiagnosticKind = 'smoke' | 'tle' | 'mle';

export interface EnvironmentToolResult {
  tool: string;
  status: EnvironmentResultStatus;
  version: string | null;
  summary: string;
}

export interface EnvironmentDiagnosticResult {
  kind: EnvironmentDiagnosticKind;
  status: EnvironmentResultStatus;
  durationMs: number;
  peakMemoryBytes: number | null;
  summary: string;
  technicalDetails: string | null;
}

export interface EnvironmentLanguageResult {
  language: SupportedLanguage;
  status: EnvironmentLanguageCheckStatus;
  tools: EnvironmentToolResult[];
  checks: EnvironmentDiagnosticResult[];
  startedAt: string | null;
  completedAt: string | null;
}

export interface EnvironmentCheckReport {
  status: EnvironmentCheckStatus;
  configFingerprint: string;
  platform: NodeJS.Platform;
  architecture: string;
  requiredLanguages: SupportedLanguage[];
  languageResults: EnvironmentLanguageResult[];
  startedAt: string | null;
  completedAt: string | null;
  message: string;
}

export type PaperPreparationUpdate = (
  | { status: 'IDLE'; hasUsablePaper: false }
  | { status: 'FETCHING'; hasUsablePaper: boolean }
  | { status: 'READY'; hasUsablePaper: true }
  | { status: 'ERROR'; hasUsablePaper: boolean; error: { code: string; message: string } }
);
export type PaperPreparationState = PaperPreparationUpdate & { revision: number };

export interface RamStoreState {
  paperPreparation: PaperPreparationState;
  examConfig: ExamConfig | null;
  /* Feature 007: the paper's two halves and the key that joins them. */
  examConfigMeta: ExamConfigMetaShape | null;
  examConfigCipher: EncryptedEnvelope | null;
  examKey: string | null;
  environmentCheckReport: EnvironmentCheckReport;
  isConfigured: boolean;
  studentInfo: StudentInformation;
  isStudentVerified: boolean;
  cryptoState: CryptoState | null;
  testResults: Record<string, JudgeRunResult>;
  hiddenTestResults: Record<string, JudgeRunResult>;
  highestTestResults: Record<string, JudgeRunResult>;
  highestHiddenTestResults: Record<string, JudgeRunResult>;
  /** Per puzzleId latest evaluation results for special rules */
  specialRuleResults: Record<string, SpecialRuleResultRecord[]>;
  highestSpecialRuleResults: Record<string, SpecialRuleResultRecord[]>;
  isTestResultDirty: boolean;
  connectionStatus: ConnectionStatus;
  backendUrl: string;
  notifications: ServerMessage[];
  messageVersion: number;
  configVersion: number;
  socketStatus: SocketConnectionStatus;
  examStatus: ExamState;
  isOfflineMode: boolean;
  /**
   * A backend address was supplied by `pre_settings.json` at startup.
   *
   * Distinct from `isConfigured`, which only becomes true once a paper has
   * actually been fetched. A deployed machine must never be shown the settings
   * form, and that has to be answerable before the first successful fetch.
   */
  isPreDeployed: boolean;
  /** Registration has succeeded at least once on this machine. */
  hasEverRegistered: boolean;
  pendingLoginSync: boolean;
  uploadVersionPreference: UploadVersionPreference;
}

export type ConnectionStatus = 'connected' | 'disconnected';
export type UploadVersionPreference = 'highest' | 'current';

// ─── Judge Result Types ─────────────────────────────────────────────

export type JudgeStatusCode = 'AC' | 'WA' | 'TLE' | 'MLE' | 'RE' | 'CE' | 'SE' | 'ABORTED';

export interface JudgeTestCaseResult {
  statusCode: JudgeStatusCode;
  input: string;
  expectingOutput: string;
  userOutput: string;
  time: string;
}

export interface JudgeRunResult {
  subtasks: JudgeTestCaseResult[][];
  totalCases: number;
  correctCount: number;
}

// ─── API Types ──────────────────────────────────────────────────────

export interface LogActionPayload {
  action: string;
  studentID: string;
  level?: string;
  timestamp?: string;
  message?: string;
  details?: unknown;
  macAddress?: string;
}

export interface UploadSubtaskResultPayload {
  visible: JudgeTestCaseResult[];
  hidden: JudgeTestCaseResult[];
}

export interface UploadResultPayload {
  studentID: string;
  testResult: Record<string, UploadSubtaskResultPayload[]>;
}

// ─── IPC Response ───────────────────────────────────────────────────

export interface IpcResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
}

// ─── Puzzle Info (for renderer) ─────────────────────────────────────

export interface PuzzleInfo {
  /**
   * Taken from the configured puzzle ID. Stored as string because it is used as
   * a key for result maps on both main and renderer.
   */
  id: string;
  title: string;
  language: SupportedLanguage;
  sectionId?: string;
  sectionTitle?: string;
  sectionDescription?: string;
  sectionMaxScore?: number;
  score?: number;
  multiplier?: number;
  subtasks?: { title: string; score?: number }[];
}

// ─── Connection Service Types ───────────────────────────────────────

export interface QueuedRequest {
  id: string;
  payload: unknown;
  timestamp: number;
}

/** Wire results use the exact configured puzzle ID as each object key. */
export interface ScoreTestCase {
  status: string;
  userOutput: string;
  expectedOutput: string;
  time: string;
}
export interface PuzzleScoreResult {
  subtasks: { visible: ScoreTestCase[]; hidden: ScoreTestCase[] }[];
  specialRuleResults: SpecialRuleResultRecord[];
}
export interface ScoreSubmission {
  score: number;
  puzzleResults?: Record<string, PuzzleScoreResult>;
  subtaskAmount?: number;
  passedSubtaskAmount?: number;
  puzzleAmount?: number;
  passedPuzzleAmount?: number;
}
