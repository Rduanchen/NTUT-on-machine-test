import { mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  canPingPublicInternet,
  listPhysicalDisks,
  writeUsbEvidence
} from '../../src/main/system/exam-monitoring';

vi.mock('node:child_process', () => ({ execFile: vi.fn() }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return { ...fs, stat: vi.fn(fs.stat) };
});

type CommandCallback = (error: Error | null, output?: { stdout: string } | string) => void;
const command = vi.mocked(
  execFile as unknown as (
    file: string,
    args: string[],
    options: object,
    callback: CommandCallback
  ) => unknown
);
function commandOutput(stdout: string) {
  return (_file: string, _args: string[], _options: object, callback: CommandCallback) =>
    callback(null, { stdout });
}

afterEach(() => vi.resetAllMocks());

describe('physical disk discovery', () => {
  it('uses Linux disk transport and associates the partition mount with the USB disk', async () => {
    command.mockImplementation(
      commandOutput(
        JSON.stringify({
          blockdevices: [
            { name: 'sda', type: 'disk', tran: 'sata', mountpoint: '/' },
            {
              name: 'sdb',
              type: 'disk',
              tran: 'usb',
              model: 'Generic USB',
              children: [
                {
                  name: 'sdb1',
                  type: 'part',
                  tran: null,
                  mountpoint: '/media/USB',
                  label: '隨身碟'
                }
              ]
            },
            { name: 'sdc', type: 'disk', tran: 'usb', model: 'External SSD' },
            { name: 'sr0', type: 'rom', tran: 'usb', mountpoint: null },
            { name: 'loop0', type: 'loop', tran: null, mountpoint: '/snap/app' }
          ]
        })
      )
    );
    await expect(listPhysicalDisks('linux')).resolves.toEqual([
      { id: 'sda', usb: false, mounts: ['/'] },
      { id: 'sdb', usb: true, mounts: ['/media/USB'], displayName: '隨身碟' },
      { id: 'sdc', usb: true, mounts: [], displayName: 'External SSD' }
    ]);
  });

  it('requests physical disks and USB partition access paths on Windows', async () => {
    const disks = [{ id: '1', usb: true, mounts: ['E:\\'], displayName: '考試備用碟' }];
    command.mockImplementation(commandOutput(JSON.stringify(disks)));
    await expect(listPhysicalDisks('win32')).resolves.toEqual(disks);
    expect(command).toHaveBeenCalledWith(
      'powershell.exe',
      expect.arrayContaining([
        expect.stringMatching(
          /BusType -eq 'USB'[\s\S]+Get-Volume[\s\S]+FileSystemLabel[\s\S]+FriendlyName/
        )
      ]),
      expect.any(Object),
      expect.any(Function)
    );
  });

  it('maps macOS APFS volumes to their USB physical disk without counting virtual disks', async () => {
    const diskData: Record<string, object> = {
      list: {
        AllDisksAndPartitions: [
          { DeviceIdentifier: 'disk0' },
          { DeviceIdentifier: 'disk4', Partitions: [{ DeviceIdentifier: 'disk4s2' }] },
          { DeviceIdentifier: 'disk5', APFSVolumes: [{ DeviceIdentifier: 'disk5s1' }] }
        ]
      },
      disk0: { VirtualOrPhysical: 'Physical', BusProtocol: 'Apple Fabric' },
      disk4: { VirtualOrPhysical: 'Physical', BusProtocol: 'USB', MediaName: 'External SSD' },
      disk4s2: {},
      disk5: {
        VirtualOrPhysical: 'Virtual',
        APFSPhysicalStores: [{ APFSPhysicalStore: 'disk4s2' }]
      },
      disk5s1: { MountPoint: '/Volumes/USB', VolumeName: '考試備用碟' }
    };
    command.mockImplementation((file, args, _options, callback) => {
      if (file === 'plutil') {
        return {
          stdin: new Writable({
            write(chunk, _encoding, done) {
              callback(null, chunk.toString());
              done();
            }
          })
        };
      }
      const key = args[0] === 'list' ? 'list' : args[2];
      callback(null, { stdout: JSON.stringify(diskData[key]) });
    });
    await expect(listPhysicalDisks('darwin')).resolves.toEqual([
      { id: 'disk0', usb: false, mounts: [] },
      { id: 'disk4', usb: true, mounts: ['/Volumes/USB'], displayName: '考試備用碟' }
    ]);
  });
});

describe('public ping', () => {
  it('requires an echo reply on Windows even when an unreachable response exits successfully', async () => {
    command.mockImplementationOnce(
      commandOutput('Reply from 10.0.0.1: Destination host unreachable.')
    );
    command.mockImplementationOnce(commandOutput('Reply from 1.1.1.1: bytes=32 time=4ms TTL=57'));
    await expect(canPingPublicInternet('win32')).resolves.toBe(false);
    await expect(canPingPublicInternet('win32')).resolves.toBe(true);
    expect(command).toHaveBeenCalledWith(
      'ping',
      ['-n', '1', '-w', '2000', '1.1.1.1'],
      expect.objectContaining({ timeout: 3000 }),
      expect.any(Function)
    );
  });

  it('handles a timed-out public ping', async () => {
    command.mockImplementation((_file, _args, _options, callback) =>
      callback(new Error('timeout'))
    );
    await expect(canPingPublicInternet('linux')).resolves.toBe(false);
  });
});

describe('USB evidence file', () => {
  const evidence = {
    evidenceId: 'sample',
    observedAt: '2026-12-09T10:00:00.000Z',
    studentId: 'student-1',
    diskId: 'disk2',
    displayName: 'USB 證據碟'
  };
  let dir: string;

  beforeEach(async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), 'ntut-exam-usb-')));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function simulateMountedUsb(): Promise<void> {
    const volume = await stat(dir);
    const mockedStat = vi.mocked(stat as (path: string) => Promise<Stats>);
    const realFs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
    mockedStat.mockImplementation(async (target) =>
      target === dir ? { ...volume, dev: volume.dev + 1 } : realFs.stat(target)
    );
  }

  it.each(['darwin', 'linux'] as const)(
    'writes a dot-prefixed evidence file on %s without overwriting it',
    async (platform) => {
      const path = join(dir, '.ntut-exam-usb-sample.txt');
      // The directory left after an eject belongs to the same disk as its parent.
      await expect(writeUsbEvidence([dir], evidence, platform)).resolves.toBe(false);
      await simulateMountedUsb();

      await expect(writeUsbEvidence([join(dir, 'missing'), dir], evidence, platform)).resolves.toBe(
        true
      );
      const body = await readFile(path, 'utf8');
      expect(JSON.parse(body)).toEqual({
        event: 'USB_STORAGE_INSERTED',
        transport: 'USB',
        ...evidence
      });

      await writeFile(path, 'existing content');
      await expect(writeUsbEvidence([dir], evidence, platform)).resolves.toBe(true);
      expect(await readFile(path, 'utf8')).toBe('existing content');
    }
  );

  it('sets the Windows Hidden attribute before writing evidence content', async () => {
    await simulateMountedUsb();
    const path = join(dir, 'ntut-exam-usb-sample.txt');
    let contentsBeforeHide: string | undefined;
    command.mockImplementation((_file, _args, _options, callback) => {
      void readFile(path, 'utf8').then((contents) => {
        contentsBeforeHide = contents;
        callback(null, { stdout: '' });
      }, callback);
    });

    await expect(writeUsbEvidence([dir], evidence, 'win32')).resolves.toBe(true);
    expect(command).toHaveBeenCalledWith(
      'attrib.exe',
      ['+H', path],
      expect.objectContaining({ windowsHide: true }),
      expect.any(Function)
    );
    expect(contentsBeforeHide).toBe('');
    expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject(evidence);
  });

  it('cleans up a Windows file when setting Hidden fails and retries successfully', async () => {
    await simulateMountedUsb();
    const path = join(dir, 'ntut-exam-usb-sample.txt');
    command.mockImplementationOnce((_file, _args, _options, callback) =>
      callback(new Error('Hidden attribute denied'))
    );

    await expect(writeUsbEvidence([dir], evidence, 'win32')).resolves.toBe(false);
    await expect(readFile(path, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });

    command.mockImplementationOnce(commandOutput(''));
    await expect(writeUsbEvidence([dir], evidence, 'win32')).resolves.toBe(true);
    expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject(evidence);
  });
});
