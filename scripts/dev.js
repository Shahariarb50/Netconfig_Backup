import { spawn } from 'node:child_process';

const root = 'C:\\Users\\DIU IT 14\\Desktop\\netconfig_backup';
const serverCwd = `${root}\\server`;
const clientCwd = `${root}\\client`;
const healthUrl = 'http://127.0.0.1:4000/api/health';

function run(command, args, cwd, label, color) {
  const child = spawn(command, args, {
    cwd,
    shell: true,
    env: process.env
  });

  const prefix = `[${label}]`;

  child.stdout.on('data', (data) => {
    process.stdout.write(`${color}${prefix}\x1b[0m ${data}`);
  });

  child.stderr.on('data', (data) => {
    process.stderr.write(`${color}${prefix}\x1b[0m ${data}`);
  });

  return child;
}

async function waitForHealth(timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(healthUrl);
      if (response.ok) return true;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('Backend did not become ready in time');
}

const children = [];
let shuttingDown = false;

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) {
      child.kill();
    }
  }
  setTimeout(() => process.exit(code), 300);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

const server = run('npm.cmd', ['run', 'dev'], serverCwd, 'server', '\x1b[36m');
children.push(server);

server.on('exit', (code) => {
  if (!shuttingDown) {
    console.error(`[server] exited with code ${code}`);
    shutdown(code || 1);
  }
});

try {
  await waitForHealth();
  const client = run('npm.cmd', ['run', 'dev'], clientCwd, 'client', '\x1b[35m');
  children.push(client);

  client.on('exit', (code) => {
    if (!shuttingDown) {
      console.error(`[client] exited with code ${code}`);
      shutdown(code || 1);
    }
  });
} catch (error) {
  console.error(`[dev] ${error.message}`);
  shutdown(1);
}
