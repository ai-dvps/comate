import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

// WeCom can accept an empty wxwork:// event without reopening its window.
// Ask Launch Services to reopen the app, including when it is already running.
export async function openWecom(openExternal: (url: string) => Promise<void>): Promise<void> {
  if (process.platform === 'darwin') {
    await run('/usr/bin/open', ['-b', 'com.tencent.WeWorkMac'], { timeout: 10_000 });
    return;
  }
  await openExternal('wxwork://');
}
