// claude CLI を1回分起動し、ストリームを読んで補完の文字列を返す。vscode に依存しない。
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, delimiter } from 'node:path';
import { createInterface } from 'node:readline';
import { stripTail } from './prompt';

export type ErrorKind = 'not-found' | 'not-logged-in' | 'rate-limit' | 'timeout' | 'cli';

export class SpindleError extends Error {
  constructor(public readonly kind: ErrorKind, message: string) {
    super(message);
  }
}

export interface Usage {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
}

export interface RunOptions {
  cliPath: string;
  model: string;
  systemPromptFile: string;
  message: string;
  /** 出力の先頭で書き写されるはずの文字列 */
  tail: string;
  /** tail を除いた本文がこの文字数を超えたら生成を止める */
  maxChars: number;
  timeoutMs: number;
  signal: AbortSignal;
  cwd: string;
}

export type StopReason = 'end' | 'max' | 'abort' | 'mismatch';

export interface RunResult {
  /** tail を除いた本文（まだ文末で切っていない） */
  body: string;
  stop: StopReason;
  /** 起動から最初の文字が届くまで */
  firstTextMs?: number;
  /** 起動から tail の後の最初の文字が届くまで */
  visibleMs?: number;
  totalMs: number;
  usage?: Usage;
}

const EXTRA_PATHS = [
  join(homedir(), '.local', 'bin'),
  join(homedir(), '.claude', 'local'),
  '/opt/homebrew/bin',
  '/usr/local/bin',
];

/** 設定が空なら、よくある場所から claude を探す。 */
export function resolveCli(configured: string): string {
  if (configured.trim()) {
    return configured.trim();
  }
  for (const dir of EXTRA_PATHS) {
    const p = join(dir, 'claude');
    if (existsSync(p)) {
      return p;
    }
  }
  return 'claude';
}

export function buildArgs(model: string, systemPromptFile: string): string[] {
  return [
    '-p',
    '--model', model,
    '--tools', '',
    '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
    '--setting-sources', '',
    '--effort', 'low',
    '--no-session-persistence',
    '--system-prompt-file', systemPromptFile,
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
  ];
}

function classify(text: string): SpindleError {
  const t = text.toLowerCase();
  if (t.includes('not logged in') || t.includes('/login') || t.includes('authentication')) {
    return new SpindleError('not-logged-in', 'Not logged in to Claude Code. Run claude in a terminal and use /login.');
  }
  if (t.includes('limit') || t.includes('quota') || t.includes('overloaded')) {
    return new SpindleError('rate-limit', `Usage limit reached or the service is busy: ${text.slice(0, 200)}`);
  }
  return new SpindleError('cli', `claude returned an error: ${text.slice(0, 300)}`);
}

export function runCompletion(opts: RunOptions): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const env = { ...process.env };
    env.PATH = [env.PATH ?? '', ...EXTRA_PATHS].filter(Boolean).join(delimiter);

    const child = spawn(opts.cliPath, buildArgs(opts.model, opts.systemPromptFile), {
      cwd: opts.cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let raw = '';
    let body = '';
    let firstTextMs: number | undefined;
    let visibleMs: number | undefined;
    let usage: Usage | undefined;
    let stop: StopReason | undefined;
    let resultError: SpindleError | undefined;
    let stderr = '';
    let settled = false;

    const finish = (err?: Error) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      opts.signal.removeEventListener('abort', onAbort);
      if (err) {
        reject(err);
      } else {
        resolve({ body, stop: stop ?? 'end', firstTextMs, visibleMs, totalMs: Date.now() - t0, usage });
      }
    };

    const halt = (reason: StopReason) => {
      stop = stop ?? reason;
      if (!child.killed) {
        child.kill('SIGTERM');
      }
    };

    const onAbort = () => halt('abort');
    opts.signal.addEventListener('abort', onAbort);
    if (opts.signal.aborted) {
      onAbort();
    }

    const timer = setTimeout(() => {
      halt('abort');
      finish(new SpindleError('timeout', `Stopped: no result within ${opts.timeoutMs}ms`));
    }, opts.timeoutMs);

    child.on('error', (e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') {
        finish(new SpindleError('not-found', `claude not found (${opts.cliPath}). Set its path in spindle.cliPath.`));
      } else {
        finish(new SpindleError('cli', e.message));
      }
    });

    child.stderr.on('data', (d) => {
      stderr += String(d);
    });

    const rl = createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      let ev: any;
      try {
        ev = JSON.parse(line);
      } catch {
        return;
      }
      if (ev.type === 'stream_event') {
        const e = ev.event ?? {};
        if (e.type === 'message_start' && e.message?.usage) {
          const u = e.message.usage;
          usage = {
            input: u.input_tokens ?? 0,
            cacheRead: u.cache_read_input_tokens ?? 0,
            cacheWrite: u.cache_creation_input_tokens ?? 0,
            output: 0,
          };
        } else if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta' && !stop) {
          firstTextMs ??= Date.now() - t0;
          raw += e.delta.text;
          const st = stripTail(opts.tail, raw);
          if (st.kind === 'mismatch') {
            halt('mismatch');
          } else if (st.kind === 'ok') {
            body = st.body;
            if (body.length > 0) {
              visibleMs ??= Date.now() - t0;
            }
            if (body.length > opts.maxChars) {
              halt('max');
            }
          }
        } else if (e.type === 'message_delta' && e.usage && usage) {
          usage.output = e.usage.output_tokens ?? usage.output;
        }
      } else if (ev.type === 'result') {
        if (ev.usage) {
          usage = {
            input: ev.usage.input_tokens ?? 0,
            cacheRead: ev.usage.cache_read_input_tokens ?? 0,
            cacheWrite: ev.usage.cache_creation_input_tokens ?? 0,
            output: ev.usage.output_tokens ?? 0,
          };
        }
        if (ev.is_error || (ev.subtype && ev.subtype !== 'success')) {
          resultError = classify(String(ev.result ?? ev.subtype ?? ''));
        }
      }
    });

    child.on('close', (code) => {
      if (stop) {
        finish();
      } else if (resultError) {
        finish(resultError);
      } else if (code !== 0 && !raw) {
        finish(classify(stderr || `exit code ${code}`));
      } else {
        // tail に届く前に終わった場合も、ここで一致を確かめる
        const st = stripTail(opts.tail, raw);
        if (st.kind !== 'ok') {
          stop = 'mismatch';
        }
        finish();
      }
    });

    child.stdin.on('error', () => {
      /* 早く終了したときの EPIPE は無視する */
    });
    child.stdin.end(opts.message);
  });
}
