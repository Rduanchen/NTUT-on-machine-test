import { createHash, randomUUID } from 'node:crypto';
import type { LogActionPayload } from '../../common/types';
import {
  canPingPublicInternet,
  formatUsbEvidence,
  listPhysicalDisks,
  PUBLIC_PING_TARGET,
  writeUsbEvidence,
  type PhysicalDisk,
  type UsbEvidence
} from '../system/exam-monitoring';
import { logAction } from './api.service';
import { logger } from './logger.service';
import { ramStore } from './ramStore.service';

const DISK_INTERVAL_MS = 3000;
const PING_INTERVAL_MS = 30000;

class ExamMonitoringService {
  private timer?: NodeJS.Timeout;
  private generation = 0;
  private scanning = false;
  private pinging = false;
  private sending = false;
  private disks?: PhysicalDisk[];
  private evidence = new Map<string, UsbEvidence>();
  private pending: LogActionPayload[] = [];
  private studentId = '';
  private backendUrl = '';
  private internetReachable = false;
  private nextPingAt = 0;

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), DISK_INTERVAL_MS);
    this.tick();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    this.generation++;
    this.disks = undefined;
    this.resetStudent('');
  }

  private resetStudent(studentId: string): void {
    this.studentId = studentId;
    this.backendUrl = ramStore.backendUrl ?? '';
    this.pending = [];
    this.evidence.clear();
    this.internetReachable = false;
    this.nextPingAt = 0;
  }

  private verifiedStudent(): string {
    return ramStore.isStudentVerified ? ramStore.studentInfo.id : '';
  }

  private activeStudent(): string {
    return ramStore.examStatus === 'IN_PROGRESS' ? this.verifiedStudent() : '';
  }

  private tick(): void {
    const studentId = this.verifiedStudent();
    if (studentId !== this.studentId || (ramStore.backendUrl ?? '') !== this.backendUrl) {
      this.resetStudent(studentId);
    }
    void this.scanDisks();
    if (this.activeStudent()) void this.probeInternet();
    void this.flushReports();
  }

  private async scanDisks(): Promise<void> {
    if (this.scanning) return;
    this.scanning = true;
    const generation = this.generation;
    const studentAtStart = this.activeStudent();
    try {
      const current = await listPhysicalDisks();
      if (generation !== this.generation) return;
      const previous = this.disks;
      this.disks = current;
      const studentId = this.activeStudent();
      if (!studentId || studentId !== studentAtStart) {
        this.evidence.clear();
        return;
      }

      for (const diskId of this.evidence.keys()) {
        if (!current.some((disk) => disk.id === diskId && disk.usb)) {
          logger.warn('[ExamMonitoring] USB removed before its evidence could be written');
          this.evidence.delete(diskId);
        }
      }
      if (previous && current.length > previous.length) {
        for (const disk of current) {
          if (!disk.usb || previous.some((entry) => entry.id === disk.id)) continue;
          const evidence = {
            evidenceId: randomUUID(),
            observedAt: new Date().toISOString(),
            studentId,
            diskId: disk.id,
            displayName: disk.displayName?.replace(/\s+/g, ' ').trim().slice(0, 120) || disk.id
          };
          this.evidence.set(disk.id, evidence);
          const { evidenceId, observedAt, diskId, displayName } = evidence;
          this.report(
            studentId,
            'USB_STORAGE_INSERTED',
            `偵測到新增 USB 儲存裝置（${displayName}）`,
            {
              evidenceId,
              observedAt,
              diskId,
              displayName,
              transport: 'USB',
              evidenceSha256: createHash('sha256')
                .update(formatUsbEvidence(evidence))
                .digest('hex'),
              previousDiskCount: previous.length,
              currentDiskCount: current.length
            }
          );
        }
      }

      for (const disk of current) {
        const evidence = this.evidence.get(disk.id);
        if (generation !== this.generation || this.activeStudent() !== studentId) return;
        if (evidence?.studentId === studentId && (await writeUsbEvidence(disk.mounts, evidence))) {
          this.evidence.delete(disk.id);
        }
      }
    } catch (error) {
      logger.warn('[ExamMonitoring] Could not read disk inventory:', error);
    } finally {
      this.scanning = false;
    }
  }

  private async probeInternet(): Promise<void> {
    if (this.pinging || Date.now() < this.nextPingAt) return;
    this.pinging = true;
    this.nextPingAt = Date.now() + PING_INTERVAL_MS;
    const generation = this.generation;
    const studentId = this.activeStudent();
    try {
      const reachable = await canPingPublicInternet();
      if (generation !== this.generation || this.activeStudent() !== studentId) return;
      if (reachable && !this.internetReachable) {
        this.report(studentId, 'PUBLIC_INTERNET_REACHABLE', '偵測到考試裝置可連通外網', {
          target: PUBLIC_PING_TARGET,
          observedAt: new Date().toISOString()
        });
      }
      this.internetReachable = reachable;
    } finally {
      this.pinging = false;
    }
  }

  private report(studentId: string, type: string, message: string, details: object): void {
    if (studentId !== this.studentId || (ramStore.backendUrl ?? '') !== this.backendUrl) return;
    logger.warn(`[ExamMonitoring] ${type}`, details);
    this.pending.push({
      action: 'alert',
      studentID: studentId,
      level: type === 'USB_STORAGE_INSERTED' ? 'error' : 'warn',
      timestamp: new Date().toISOString(),
      message,
      details: { ...details, type, message }
    });
    void this.flushReports();
  }

  private async flushReports(): Promise<void> {
    if (this.sending || !ramStore.cryptoState?.userSessionID) return;
    this.sending = true;
    const pending = this.pending;
    try {
      while (
        pending === this.pending &&
        pending.length &&
        this.verifiedStudent() === this.studentId &&
        (ramStore.backendUrl ?? '') === this.backendUrl
      ) {
        const result = await logAction(pending[0]);
        if (!result.success) return;
        pending.shift();
      }
    } finally {
      this.sending = false;
    }
  }
}

export const examMonitoringService = new ExamMonitoringService();
