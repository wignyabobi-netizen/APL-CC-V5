import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app, utilityProcess, type UtilityProcess } from 'electron';
import { APP_ORIGIN } from './protocol';

export interface BridgeInfo {
  url: string;
  managed: boolean;
  running: boolean;
  port: number;
  safeStorageAvailable: boolean;
  authError?: string | null;
}

export class ManagedBridgeManager {
  private proc: UtilityProcess | null = null;
  private readonly requestedPort: number;
  private boundPort: number;
  private readonly userDataDir: string;
  private readonly bridgeEntryPath: string;
  private readonly devServerUrl?: string;
  private readonly logDir: string;
  private readonly lockFile: string;
  private readonly token: string;
  private readonly sessionToken: string;
  private readonly safeStorageAvailable: boolean;
  private readonly authError: string | null;
  private running = false;

  constructor(options: {
    userDataDir: string;
    bridgeEntryPath: string;
    port?: number;
    devServerUrl?: string;
    initialToken?: string | null;
    safeStorageAvailable?: boolean;
    authError?: string | null;
  }) {
    this.userDataDir = options.userDataDir;
    this.bridgeEntryPath = options.bridgeEntryPath;
    this.requestedPort = options.port !== undefined && Number.isFinite(options.port) ? Number(options.port) : 47120;
    this.boundPort = this.requestedPort;
    this.devServerUrl = options.devServerUrl;
    this.logDir = path.join(this.userDataDir, 'logs');
    this.lockFile = path.join(this.userDataDir, 'bridge.lock');
    this.safeStorageAvailable = Boolean(options.safeStorageAvailable);
    this.authError = options.authError || null;

    // Never read or write a plaintext `userData/bridge-token` fallback file.
    // Permanent storage lives exclusively in OS safeStorage; when unavailable,
    // keep only a per-launch in-memory ephemeral token and surface the error.
    this.token =
      options.initialToken && options.initialToken.trim().length >= 16
        ? options.initialToken.trim()
        : crypto.randomBytes(32).toString('hex');

    // Ephemeral per-launch session token shared with the trusted Electron renderer.
    // The permanent safeStorage token is never exposed to the renderer process.
    this.sessionToken = crypto.randomBytes(32).toString('hex');
  }

  getToken(): string {
    return this.token;
  }

  getSessionToken(): string {
    return this.sessionToken;
  }

  getLogDir(): string {
    return this.logDir;
  }

  getInfo(): BridgeInfo {
    return {
      url: `http://127.0.0.1:${this.boundPort}`,
      managed: true,
      running: this.running && this.proc !== null,
      port: this.boundPort,
      safeStorageAvailable: this.safeStorageAvailable,
      authError: this.authError,
    };
  }

  async start(): Promise<{ ok: boolean; error?: string }> {
    if (this.proc && this.running) {
      return { ok: true };
    }
    if (!fs.existsSync(this.bridgeEntryPath)) {
      return { ok: false, error: `Local Bridge entrypoint missing: ${this.bridgeEntryPath}` };
    }

    fs.mkdirSync(this.logDir, { recursive: true });
    const allowedOrigins = [APP_ORIGIN];
    if (this.devServerUrl) {
      try {
        allowedOrigins.push(new URL(this.devServerUrl).origin);
      } catch {
        // Ignore invalid dev URL
      }
    }

    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      CLAUDE_BRIDGE_PORT: String(this.requestedPort),
      CLAUDE_BRIDGE_TOKEN: this.token,
      CLAUDE_BRIDGE_SESSION_TOKEN: this.sessionToken,
      CLAUDE_BRIDGE_LOG_DIR: this.logDir,
      CLAUDE_BRIDGE_LOCK_FILE: this.lockFile,
      ALLOWED_ORIGINS: allowedOrigins.join(','),
      // Force default UltraCode/effort max unless user overrides per-session; never silently downgrade from parent env
      CLAUDE_CODE_EFFORT_LEVEL: 'max',
    };

    return new Promise((resolve) => {
      let settled = false;
      const finish = (res: { ok: boolean; error?: string }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(res);
      };

      const timer = setTimeout(() => {
        void this.probeHealth().then((healthy) => {
          this.running = healthy;
          finish(healthy ? { ok: true } : { ok: false, error: 'Timed out waiting for Local Bridge.' });
        });
      }, 10_000);

      try {
        const child = utilityProcess.fork(this.bridgeEntryPath, [], {
          env: childEnv,
          serviceName: 'APL-CC Local Bridge',
          stdio: 'pipe',
          cwd: path.dirname(this.bridgeEntryPath),
        });
        this.proc = child;

        child.on('message', (msg: unknown) => {
          const data = msg as { type?: string; message?: string; port?: number };
          if (data?.type === 'bridge:ready') {
            if (typeof data.port === 'number' && data.port > 0) {
              this.boundPort = data.port;
            }
            this.running = true;
            finish({ ok: true });
          } else if (data?.type === 'bridge:error') {
            this.running = false;
            finish({ ok: false, error: data.message || 'Local Bridge failed to start.' });
          }
        });

        child.on('exit', () => {
          this.running = false;
          if (this.proc === child) {
            this.proc = null;
          }
          finish({ ok: false, error: 'Local Bridge exited before becoming ready.' });
        });
      } catch (err) {
        this.running = false;
        this.proc = null;
        finish({
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to fork Local Bridge.',
        });
      }
    });
  }

  private async probeHealth(): Promise<boolean> {
    if (!this.boundPort) return false;
    try {
      const res = await fetch(`http://127.0.0.1:${this.boundPort}/health`);
      return res.ok;
    } catch {
      return false;
    }
  }

  async stop(): Promise<void> {
    const child = this.proc;
    this.running = false;
    if (!child) return;

    await new Promise<void>((resolve) => {
      let done = false;
      const complete = () => {
        if (done) return;
        done = true;
        clearTimeout(killTimer);
        if (this.proc === child) this.proc = null;
        resolve();
      };

      child.once('exit', complete);
      try {
        child.postMessage({ type: 'bridge:shutdown' });
      } catch {
        // Fall through to kill
      }

      const killTimer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // Ignore already exited
        }
        complete();
      }, 3000);
    });
  }

  async restart(): Promise<{ ok: boolean; error?: string }> {
    await this.stop();
    return this.start();
  }
}

export function resolveBridgeEntryPath(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'local-bridge', 'bridge.js');
  }
  return path.resolve(app.getAppPath(), 'local-bridge', 'bridge.js');
}
