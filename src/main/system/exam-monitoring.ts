import { execFile } from 'node:child_process';
import { open, realpath, stat, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, parse, resolve } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export interface PhysicalDisk {
  id: string;
  usb: boolean;
  mounts: string[];
  displayName?: string;
}

export interface UsbEvidence {
  evidenceId: string;
  observedAt: string;
  studentId: string;
  diskId: string;
  displayName: string;
}

async function command(file: string, args: string[]): Promise<string> {
  const result = await exec(file, args, { timeout: 8000, windowsHide: true });
  return result.stdout;
}

interface LinuxBlockDevice {
  name: string;
  type: string;
  tran: string | null;
  mountpoint: string | null;
  label?: string | null;
  model?: string | null;
  children?: LinuxBlockDevice[];
}

function linuxVolumes(device: LinuxBlockDevice): LinuxBlockDevice[] {
  return [device, ...(device.children ?? []).flatMap(linuxVolumes)];
}

const windowsDisks = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$disks = @(Get-Disk | ForEach-Object {
  $disk = $_
  $usb = $disk.BusType -eq 'USB'
  $mounts = @()
  $displayName = $null
  if ($usb) {
    $partitions = @(Get-Partition -DiskNumber $disk.Number -ErrorAction SilentlyContinue)
    $mounts = @($partitions |
      ForEach-Object { $_.AccessPaths } | Where-Object { $_ -match '^[A-Z]:\\' })
    if ($partitions.Count -gt 0) {
      $displayName = $partitions | Get-Volume -ErrorAction SilentlyContinue |
        Where-Object { -not [string]::IsNullOrWhiteSpace($_.FileSystemLabel) } |
        Sort-Object -Property @{ Expression = { [bool]$_.DriveLetter }; Descending = $true } |
        Select-Object -First 1 -ExpandProperty FileSystemLabel
    }
    if (-not $displayName) { $displayName = $disk.FriendlyName }
  }
  @{ id = [string]$disk.Number; usb = $usb; mounts = $mounts; displayName = [string]$displayName }
})
ConvertTo-Json -InputObject $disks -Depth 4 -Compress
`;

interface MacDisk {
  DeviceIdentifier: string;
  Partitions?: MacDisk[];
  APFSVolumes?: MacDisk[];
}

interface MacDiskInfo {
  VirtualOrPhysical?: string;
  BusProtocol?: string;
  MountPoint?: string;
  VolumeName?: string;
  MediaName?: string;
  APFSPhysicalStores?: { APFSPhysicalStore: string }[];
}

async function macPlist(args: string[]): Promise<unknown> {
  const { stdout } = await exec('diskutil', args, { timeout: 8000 });
  // plutil reads stdin so the disk metadata does not enter shell arguments or a temp file.
  return await new Promise((resolve, reject) => {
    const child = execFile(
      'plutil',
      ['-convert', 'json', '-o', '-', '-'],
      { timeout: 8000 },
      (error, json) => {
        if (error) return reject(error);
        try {
          resolve(JSON.parse(json));
        } catch (parseError) {
          reject(parseError);
        }
      }
    );
    child.stdin?.on('error', reject);
    child.stdin?.end(stdout);
  });
}

async function listMacDisks(): Promise<PhysicalDisk[]> {
  const inventory = (await macPlist(['list', '-plist'])) as { AllDisksAndPartitions: MacDisk[] };
  const disks = await Promise.all(
    inventory.AllDisksAndPartitions.map(async (disk) => ({
      disk,
      info: (await macPlist(['info', '-plist', disk.DeviceIdentifier])) as MacDiskInfo
    }))
  );
  const physicalDisks = disks.filter(({ info }) => info.VirtualOrPhysical === 'Physical');
  return Promise.all(
    physicalDisks.map(async ({ disk, info }) => {
      const usb = info.BusProtocol?.toUpperCase() === 'USB';
      if (!usb) return { id: disk.DeviceIdentifier, usb, mounts: [] };
      const partitions = disk.Partitions ?? [];
      const storeIds = new Set(
        [disk, ...partitions].map((partition) => partition.DeviceIdentifier)
      );
      const apfsVolumes = disks
        .filter(
          ({ info }) =>
            info.APFSPhysicalStores?.length === 1 &&
            storeIds.has(info.APFSPhysicalStores[0].APFSPhysicalStore)
        )
        .flatMap(({ disk }) => disk.APFSVolumes ?? disk.Partitions ?? []);
      const volumes = await Promise.allSettled(
        [...partitions, ...apfsVolumes].map(
          async (volume) =>
            (await macPlist(['info', '-plist', volume.DeviceIdentifier])) as MacDiskInfo
        )
      );
      const volumeInfo = [
        info,
        ...volumes.flatMap((volume) => (volume.status === 'fulfilled' ? [volume.value] : []))
      ];
      const mounted = volumeInfo.filter((volume) => volume.MountPoint);
      const displayName =
        mounted.find((volume) => volume.VolumeName?.trim())?.VolumeName ??
        volumeInfo.find((volume) => volume.VolumeName?.trim())?.VolumeName ??
        info.MediaName;
      return {
        id: disk.DeviceIdentifier,
        usb,
        mounts: mounted.map((volume) => volume.MountPoint!),
        displayName
      };
    })
  );
}

export async function listPhysicalDisks(platform = process.platform): Promise<PhysicalDisk[]> {
  if (platform === 'win32') {
    return JSON.parse(
      await command('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', windowsDisks])
    );
  }
  if (platform === 'darwin') return listMacDisks();
  if (platform === 'linux') {
    const inventory = JSON.parse(
      await command('lsblk', ['--json', '--output', 'NAME,TYPE,TRAN,MOUNTPOINT,LABEL,MODEL'])
    ) as { blockdevices: LinuxBlockDevice[] };
    return inventory.blockdevices
      .filter((device) => device.type === 'disk')
      .map((device) => {
        const usb = device.tran === 'usb';
        const volumes = linuxVolumes(device);
        const mounted = volumes.filter((volume) => volume.mountpoint);
        const displayName = usb
          ? (mounted.find((volume) => volume.label?.trim())?.label ??
            volumes.find((volume) => volume.label?.trim())?.label ??
            device.model ??
            undefined)
          : undefined;
        return {
          id: device.name,
          usb,
          mounts: mounted.map((volume) => volume.mountpoint!),
          displayName
        };
      });
  }
  return [];
}

export const PUBLIC_PING_TARGET = '1.1.1.1';

export async function canPingPublicInternet(platform = process.platform): Promise<boolean> {
  const args = platform === 'win32' ? ['-n', '1', '-w', '2000'] : ['-n', '-c', '1'];
  try {
    const result = await exec('ping', [...args, PUBLIC_PING_TARGET], {
      timeout: 3000,
      windowsHide: true
    });
    // Windows ping can exit successfully after receiving a destination-unreachable reply.
    return platform !== 'win32' || /\bTTL\s*=\s*\d+/i.test(result.stdout);
  } catch {
    return false;
  }
}

export function formatUsbEvidence(evidence: UsbEvidence): string {
  return (
    JSON.stringify({ event: 'USB_STORAGE_INSERTED', transport: 'USB', ...evidence }, null, 2) + '\n'
  );
}

async function writeHiddenFile(path: string, contents: string, windows: boolean): Promise<void> {
  const file = await open(path, 'wx', 0o600);
  try {
    try {
      if (windows) await command('attrib.exe', ['+H', path]);
      await file.writeFile(contents);
    } finally {
      await file.close();
    }
  } catch (error) {
    // This path was created by this attempt. Clean up so the next scan can retry.
    await unlink(path).catch(() => {});
    throw error;
  }
}

export async function writeUsbEvidence(
  mounts: string[],
  evidence: UsbEvidence,
  platform = process.platform
): Promise<boolean> {
  const windows = platform === 'win32';
  const filename = `${windows ? '' : '.'}ntut-exam-usb-${evidence.evidenceId}.txt`;
  for (const mount of mounts) {
    if (!isAbsolute(mount)) continue;
    try {
      const canonical = await realpath(mount);
      const expectedPath = resolve(mount);
      const samePath = windows
        ? expectedPath.toLowerCase() === canonical.toLowerCase()
        : expectedPath === canonical;
      if (!samePath || (!windows && canonical === parse(canonical).root)) continue;

      // An eject may leave a directory at the former mount path on the local disk.
      const parent = dirname(canonical);
      if (canonical !== parent) {
        const [volume, parentVolume] = await Promise.all([stat(canonical), stat(parent)]);
        if (volume.dev === parentVolume.dev) continue;
      }
      await writeHiddenFile(join(canonical, filename), formatUsbEvidence(evidence), windows);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return true;
      // A volume can be read-only or disappear during the write. Try the next volume.
    }
  }
  return false;
}
