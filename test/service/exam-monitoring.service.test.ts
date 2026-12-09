import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logAction } from '../../src/main/services/api.service';
import { examMonitoringService } from '../../src/main/services/exam-monitoring.service';
import { ramStore } from '../../src/main/services/ramStore.service';
import {
  canPingPublicInternet,
  formatUsbEvidence,
  listPhysicalDisks,
  writeUsbEvidence,
  type PhysicalDisk
} from '../../src/main/system/exam-monitoring';

vi.mock('../../src/main/services/api.service', () => ({ logAction: vi.fn() }));
vi.mock('../../src/main/services/logger.service', () => ({ logger: { warn: vi.fn() } }));
vi.mock('../../src/main/system/exam-monitoring', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/system/exam-monitoring')>()),
  canPingPublicInternet: vi.fn(),
  listPhysicalDisks: vi.fn(),
  writeUsbEvidence: vi.fn()
}));

const internalDisk: PhysicalDisk = { id: 'disk0', usb: false, mounts: [] };
const usbDisk: PhysicalDisk = {
  id: 'disk1',
  usb: true,
  mounts: ['/media/USB'],
  displayName: '教室隨身碟'
};

async function startMonitoring(): Promise<void> {
  examMonitoringService.start();
  await vi.advanceTimersByTimeAsync(0);
}

describe('exam monitoring', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetAllMocks();
    ramStore.clear();
    ramStore.backendUrl = 'http://exam.local';
    ramStore.examStatus = 'IN_PROGRESS';
    ramStore.studentInfo = { id: 'student-1', name: 'Test student' };
    ramStore.isStudentVerified = true;
    ramStore.cryptoState = { userSessionID: 'secret-session', aesKeyHex: 'secret-key' };
    vi.mocked(listPhysicalDisks).mockResolvedValue([internalDisk]);
    vi.mocked(canPingPublicInternet).mockResolvedValue(false);
    vi.mocked(writeUsbEvidence).mockResolvedValue(true);
    vi.mocked(logAction).mockResolvedValue({ success: true });
  });

  afterEach(() => {
    examMonitoringService.stop();
    vi.useRealTimers();
  });

  it('reports a new USB disk and writes evidence with the same ID and observed time', async () => {
    await startMonitoring();
    vi.mocked(listPhysicalDisks).mockResolvedValue([internalDisk, usbDisk]);
    await vi.advanceTimersByTimeAsync(6000);

    expect(logAction).toHaveBeenCalledTimes(1);
    expect(writeUsbEvidence).toHaveBeenCalledTimes(1);
    const [, evidence] = vi.mocked(writeUsbEvidence).mock.calls[0];
    expect(writeUsbEvidence).toHaveBeenCalledWith(usbDisk.mounts, {
      evidenceId: expect.any(String),
      observedAt: expect.any(String),
      studentId: 'student-1',
      diskId: 'disk1',
      displayName: '教室隨身碟'
    });
    expect(logAction).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'alert',
        level: 'error',
        message: '偵測到新增 USB 儲存裝置（教室隨身碟）',
        details: expect.objectContaining({
          type: 'USB_STORAGE_INSERTED',
          displayName: '教室隨身碟',
          message: '偵測到新增 USB 儲存裝置（教室隨身碟）',
          evidenceId: evidence.evidenceId,
          observedAt: evidence.observedAt,
          evidenceSha256: createHash('sha256').update(formatUsbEvidence(evidence)).digest('hex'),
          transport: 'USB',
          previousDiskCount: 1,
          currentDiskCount: 2
        })
      })
    );
    expect(JSON.stringify(evidence)).not.toContain('secret-session');
  });

  it('ignores existing devices, a peripheral that adds no disk, and non-USB disks', async () => {
    vi.mocked(listPhysicalDisks).mockResolvedValue([internalDisk, usbDisk]);
    await startMonitoring();
    await vi.advanceTimersByTimeAsync(3000);
    vi.mocked(listPhysicalDisks).mockResolvedValue([
      internalDisk,
      usbDisk,
      {
        id: 'disk2',
        usb: false,
        mounts: []
      }
    ]);
    await vi.advanceTimersByTimeAsync(3000);
    expect(logAction).not.toHaveBeenCalled();
    expect(writeUsbEvidence).not.toHaveBeenCalled();
  });

  it('reports once even when the volume finishes mounting later', async () => {
    await startMonitoring();
    vi.mocked(listPhysicalDisks).mockResolvedValue([
      internalDisk,
      { ...usbDisk, mounts: [], displayName: '' }
    ]);
    vi.mocked(writeUsbEvidence).mockResolvedValueOnce(false);
    await vi.advanceTimersByTimeAsync(3000);
    expect(logAction).toHaveBeenCalledTimes(1);
    expect(logAction).toHaveBeenCalledWith(
      expect.objectContaining({
        message: '偵測到新增 USB 儲存裝置（disk1）'
      })
    );

    vi.mocked(listPhysicalDisks).mockResolvedValue([internalDisk, usbDisk]);
    await vi.advanceTimersByTimeAsync(6000);
    expect(logAction).toHaveBeenCalledTimes(1);
    expect(writeUsbEvidence).toHaveBeenCalledTimes(2);
    expect(writeUsbEvidence).toHaveBeenLastCalledWith(
      usbDisk.mounts,
      vi.mocked(writeUsbEvidence).mock.calls[0][1]
    );
  });

  it('retries a failed report while the same student session is active', async () => {
    await startMonitoring();
    vi.mocked(logAction).mockResolvedValueOnce({
      success: false,
      error: { code: 'NO_RESPONSE', message: 'offline' }
    });
    vi.mocked(listPhysicalDisks).mockResolvedValue([internalDisk, usbDisk]);
    await vi.advanceTimersByTimeAsync(6000);
    expect(logAction).toHaveBeenCalledTimes(2);
    expect(vi.mocked(logAction).mock.calls[1]).toEqual(vi.mocked(logAction).mock.calls[0]);
    expect(writeUsbEvidence).toHaveBeenCalledTimes(1);
  });

  it('only reports successful public pings and rearms once connectivity drops', async () => {
    vi.mocked(canPingPublicInternet)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    await startMonitoring();
    expect(logAction).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60000);
    expect(logAction).toHaveBeenCalledTimes(1);
    expect(logAction).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'alert',
        level: 'warn',
        details: expect.objectContaining({
          type: 'PUBLIC_INTERNET_REACHABLE',
          target: '1.1.1.1'
        })
      })
    );
    await vi.advanceTimersByTimeAsync(60000);
    expect(logAction).toHaveBeenCalledTimes(2);
  });

  it('uses the pre-exam disk baseline and stops detecting events after the exam', async () => {
    ramStore.examStatus = 'SETUP_FINISHED';
    await startMonitoring();
    expect(canPingPublicInternet).not.toHaveBeenCalled();

    ramStore.examStatus = 'IN_PROGRESS';
    vi.mocked(listPhysicalDisks).mockResolvedValue([internalDisk, usbDisk]);
    await vi.advanceTimersByTimeAsync(3000);
    expect(logAction).toHaveBeenCalledTimes(1);

    ramStore.examStatus = 'FINISHED';
    vi.mocked(listPhysicalDisks).mockResolvedValue([
      internalDisk,
      usbDisk,
      {
        id: 'disk2',
        usb: true,
        mounts: []
      }
    ]);
    await vi.advanceTimersByTimeAsync(30000);
    expect(canPingPublicInternet).toHaveBeenCalledTimes(1);
    expect(logAction).toHaveBeenCalledTimes(1);
  });
});
