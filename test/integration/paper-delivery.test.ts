import { createServer, type Server } from 'node:http';
import { createDecipheriv } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ipcMain } from 'electron';
import { ramStore } from '../../src/main/services/ramStore.service';
import { configService } from '../../src/main/services/config.service';
import { registerAuthIpc } from '../../src/main/ipc/auth.ipc';
import delivery from '../fixtures/paper-delivery.fixture.json';
vi.mock('systeminformation', () => ({
  baseboard: vi.fn().mockResolvedValue({ serial: 'paired-device' })
}));
vi.mock('../../src/main/services/logger.service', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), silly: vi.fn() },
  logServerEvent: vi.fn()
}));
vi.mock('../../src/main/services/environment-check.service', () => ({
  environmentCheckService: { applyMeta: vi.fn().mockResolvedValue(undefined) }
}));
vi.mock('../../src/main/services/connection.service', () => ({
  connectionService: { start: vi.fn() }
}));
vi.mock('../../src/main/services/message-sync.service', () => ({
  messageSyncService: { start: vi.fn() }
}));
vi.mock('../../src/main/services/judge-manager.service', () => ({
  judgeManager: { runJudge: vi.fn() }
}));
vi.mock('../../src/main/services/node-judger.service', () => ({
  getExtensionForLanguage: () => '.c'
}));
let server: Server | undefined;
let requests: { method: string | undefined; url: string | undefined; body: string }[] = [];

async function stopServer(): Promise<void> {
  if (!server) return;
  const running = server;
  server = undefined;
  running.closeAllConnections();
  await new Promise<void>((resolve, reject) => running.close(error => error ? reject(error) : resolve()));
}

afterEach(async () => {
  await stopServer();
  ramStore.clear();
});

/** A wire-contract fixture server; backend behavior is tested in its own repository. */
async function startServer(): Promise<number> {
  requests = [];
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', chunk => chunks.push(Buffer.from(chunk)));
    request.on('end', () => {
      requests.push({ method: request.method, url: request.url, body: Buffer.concat(chunks).toString('utf8') });
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(delivery.response));
    });
  });
  await new Promise<void>((resolve, reject) => {
    server!.once('error', reject);
    server!.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Fixture server has no TCP port');
  return address.port;
}

describe('registered-device HTTP paper delivery', () => {
  it('delivers without a student session, then logs in and opens the paper with the network gone', async () => {
    const port = await startServer();
    ramStore.clear();
    ramStore.backendUrl = `http://127.0.0.1:${port}`;
    ramStore.cryptoState = { aesKeyHex: 'ab'.repeat(32), userSessionID: '' };
    ramStore.hasEverRegistered = true;
    ramStore.examStatus = 'SETUP_FINISHED';
    expect((await configService.preparePaper()).success).toBe(true);
    expect(ramStore.examConfig).toBeNull();
    expect(ramStore.isStudentVerified).toBe(false);
    expect(ramStore.paperPreparation.status).toBe('READY');
    expect(ramStore.examConfigMeta).toEqual(delivery.payload.meta);
    expect(ramStore.examConfigCipher).toEqual(delivery.payload.cipher);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ method: 'POST', url: '/user/exam/config' });
    const envelope = JSON.parse(requests[0].body);
    expect(envelope.device_uuid).toBe('paired-device');
    const decipher = createDecipheriv('aes-256-gcm', Buffer.from('ab'.repeat(32), 'hex'), Buffer.from(envelope.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
    const requestBody = JSON.parse(Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, 'base64')), decipher.final()
    ]).toString('utf8'));
    expect(requestBody).toEqual({ timestamp: expect.any(Number), nonce: expect.any(String), session_token: '' });
    await stopServer();
    registerAuthIpc();
    // The HTTP fixture server is stopped, so the production login API must use its network-error fallback.
    const invoke = (
      ipcMain as unknown as {
        _invokeHandler: (
          channel: string,
          event: object,
          id: string
        ) => Promise<{ success: boolean }>;
      }
    )._invokeHandler;
    expect((await invoke('auth:login', {}, 'not-in-the-roster')).success).toBe(false);
    const expected = delivery.config;
    expect((await invoke('auth:login', {}, expected.accessibleUsers[0].id)).success).toBe(true);
    expect(ramStore.pendingLoginSync).toBe(true);
    expect((await configService.startWithPassword('wrong-password')).success).toBe(false);
    expect(ramStore.examStatus).toBe('SETUP_FINISHED');
    expect(
      (await configService.startWithPassword(expected.environmentVariables.startPassword)).success
    ).toBe(true);
    expect(ramStore.examStatus).toBe('IN_PROGRESS');
    expect(ramStore.examConfig?.sections?.[0].puzzles[0].title).toBe(
      expected.sections[0].puzzles[0].title
    );
  }, 30000);
});
