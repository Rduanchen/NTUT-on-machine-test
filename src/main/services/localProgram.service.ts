import { app } from 'electron';
import path from 'path';
import fs from 'fs';
import admzip from 'adm-zip';
import { logger } from './logger.service';
import type { UploadVersionPreference } from '../../common/types';
import { isValidPuzzleId } from '../../common/puzzle-id';

function validateFileComponent(value: string, label: string): void {
  if (!isValidPuzzleId(value)) {
    throw new Error(`Invalid ${label} for local program storage`);
  }
}

/**
 * Local Program Store - Manages student code files in a temp directory
 *
 * Lifecycle:
 * - on app start: create temp directory
 * - on app close: delete temp directory and all files
 *
 * Features:
 * - addFile(puzzleId, extension, sourcePath): copy file to temp with an encoded puzzle ID and explicit version
 * - deleteTempDir(): remove all files
 * - zipTempDir(): package all files as zip Buffer
 */

class LocalProgramStoreService {
  private static instance: LocalProgramStoreService;
  private tempDir: string;

  private constructor() {
    const tempRoot = app.getPath('temp');
    this.tempDir = fs.mkdtempSync(path.join(tempRoot, 'ntut-exam-'));
    logger.info(`[LocalProgram] Temp directory created: ${this.tempDir}`);
  }

  public static getInstance(): LocalProgramStoreService {
    if (!LocalProgramStoreService.instance) {
      LocalProgramStoreService.instance = new LocalProgramStoreService();
    }
    return LocalProgramStoreService.instance;
  }

  /** Get the temp directory path */
  public getTempDir(): string {
    return this.tempDir;
  }

  /**
   * Add a file to the temp directory.
   * Copies the source file using an encoded puzzle ID and current version.
   * Replaces any existing file for the same puzzle.
   */
  public addFile(puzzleId: string, extension: string, sourcePath: string): string {
    return this.saveFile(puzzleId, extension, sourcePath, 'current');
  }

  public saveHighestScoreFile(puzzleId: string, extension: string, sourcePath: string): string {
    return this.saveFile(puzzleId, extension, sourcePath, 'highest');
  }

  private saveFile(puzzleId: string, extension: string, sourcePath: string, version: UploadVersionPreference): string {
    if (typeof sourcePath !== 'string' || sourcePath.length === 0) {
      throw new Error(`No source file path was given for puzzle ${puzzleId}`);
    }
    validateFileComponent(puzzleId, 'puzzle ID');
    if (!/^[a-zA-Z0-9]+$/.test(extension)) throw new Error('Invalid extension for local program storage');
    const prefix = `${Buffer.from(puzzleId, 'utf8').toString('hex')}.${version}.`;
    const destPath = path.join(this.tempDir, `${prefix}${extension.toLowerCase()}`);
    if (path.basename(destPath).length > 200 || destPath.length > 240) {
      throw new Error('Puzzle ID exceeds local program path length limit');
    }
    if (path.resolve(sourcePath) !== path.resolve(destPath)) fs.copyFileSync(sourcePath, destPath);
    // Remove the previous extension only after the replacement has been saved.
    for (const name of this.listFiles()) {
      if (name.startsWith(prefix) && name !== path.basename(destPath)) fs.unlinkSync(path.join(this.tempDir, name));
    }
    return destPath;
  }

  /** Delete the entire temp directory and all files */
  public deleteTempDir(): void {
    try {
      if (fs.existsSync(this.tempDir)) {
        fs.rmSync(this.tempDir, { recursive: true, force: true });
        logger.silly(`[LocalProgram] Temp directory removed: ${this.tempDir}`);
      }
    } catch (error) {
      logger.error('[LocalProgram] Error deleting temp directory:', error);
    }
  }

  /**
   * Discard the previous exam's files and start a fresh directory.
   *
   * Unlike `deleteTempDir`, which runs at shutdown, this leaves the store
   * usable: the same machine can be used for the next exam without a restart.
   * The old answers must not survive into it.
   */
  public reset(): void {
    this.deleteTempDir();
    try {
      const tempRoot = app.getPath('temp');
      this.tempDir = fs.mkdtempSync(path.join(tempRoot, 'ntut-exam-'));
      logger.info(`[LocalProgram] Store reset; new directory: ${this.tempDir}`);
    } catch (error) {
      logger.error('[LocalProgram] Error recreating temp directory:', error);
    }
  }

  /** Package files in temp directory as a zip according to preference, returns Buffer */
  public zipTempDir(preference: UploadVersionPreference = 'current'): Buffer {
    const zip = new admzip();
    const entries = this.getStoredProgramEntries(preference);
    for (const entry of entries) {
      // The entry.filePath points to either the current or the highest file
      // We want it to be named simply `${puzzleId}.${extension}` inside the zip
      const extension = path.extname(entry.filePath).slice(1);
      const zipFileName = `${entry.puzzleId}.${extension}`;
      zip.addLocalFile(entry.filePath, '', zipFileName);
    }
    return zip.toBuffer();
  }

  /** Check if temp directory has any files */
  public hasFiles(): boolean {
    try {
      const files = fs.readdirSync(this.tempDir);
      return files.length > 0;
    } catch {
      return false;
    }
  }

  /** List all files in the temp directory */
  public listFiles(): string[] {
    try {
      return fs.readdirSync(this.tempDir);
    } catch {
      return [];
    }
  }

  /** Get the stored file path for a given puzzle id based on version preference */
  public getFilePathForPuzzle(puzzleId: string, preference: UploadVersionPreference = 'current'): string | null {
    validateFileComponent(puzzleId, 'puzzle ID');
    const prefix = `${Buffer.from(puzzleId, 'utf8').toString('hex')}.`;
    const files = this.listFiles();
    const highest = preference === 'highest' ? files.find(name => name.startsWith(`${prefix}highest.`)) : undefined;
    const selected = highest || files.find(name => name.startsWith(`${prefix}current.`));
    return selected ? path.join(this.tempDir, selected) : null;
  }

  /** Decode file identity independently of punctuation or case in puzzle IDs. */
  public getStoredProgramEntries(preference: UploadVersionPreference = 'current'): Array<{ puzzleId: string; filePath: string }> {
    const ids = new Set<string>();
    for (const name of this.listFiles()) {
      const match = /^([0-9a-f]+)\.(current|highest)\.([a-z0-9]+)$/.exec(name);
      if (!match) continue;
      const id = Buffer.from(match[1], 'hex').toString('utf8');
      if (isValidPuzzleId(id) && Buffer.from(id, 'utf8').toString('hex') === match[1]) ids.add(id);
    }
    return [...ids].flatMap(puzzleId => {
      const filePath = this.getFilePathForPuzzle(puzzleId, preference);
      return filePath ? [{ puzzleId, filePath }] : [];
    });
  }
}

export const localProgramStore = LocalProgramStoreService.getInstance();
