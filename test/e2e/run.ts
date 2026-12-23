// 実際の VS Code（ユーザー設定とは別のプロファイル）で拡張を読み込み、suite.ts を実行する。
import { runTests } from '@vscode/test-electron';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

async function main() {
  const root = resolve(__dirname, '../../..');
  const profile = mkdtempSync(join(tmpdir(), 'spindle-e2e-'));
  await runTests({
    vscodeExecutablePath: process.env.VSCODE_PATH ?? '/Applications/Visual Studio Code.app/Contents/MacOS/Code',
    extensionDevelopmentPath: root,
    extensionTestsPath: resolve(__dirname, 'suite.js'),
    launchArgs: ['--disable-extensions', `--user-data-dir=${join(profile, 'user')}`, `--extensions-dir=${join(profile, 'ext')}`, profile],
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
