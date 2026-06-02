import { exec as execCallback } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execCallback);
const port = Number(process.env.PORT || 4000);

async function killExistingListener(targetPort) {
  if (process.platform === 'win32') {
    const { stdout } = await exec(`netstat -ano | findstr :${targetPort}`).catch(() => ({ stdout: '' }));
    const lines = String(stdout || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .filter((line) => /\bLISTENING\b/i.test(line));

    const pids = [...new Set(lines.map((line) => {
      const parts = line.split(/\s+/);
      return Number(parts[parts.length - 1]);
    }).filter((pid) => Number.isInteger(pid) && pid > 0 && pid !== process.pid))];

    for (const pid of pids) {
      await exec(`taskkill /PID ${pid} /F`).catch(() => null);
    }
    return;
  }

  const { stdout } = await exec(`lsof -ti tcp:${targetPort}`).catch(() => ({ stdout: '' }));
  const pids = [...new Set(String(stdout || '')
    .split(/\r?\n/)
    .map((value) => Number(value.trim()))
    .filter((pid) => Number.isInteger(pid) && pid > 0 && pid !== process.pid))];

  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {}
  }
}

await killExistingListener(port);
await import('../src/index.js');
