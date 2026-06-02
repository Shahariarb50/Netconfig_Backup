import { Client as SshClient } from 'ssh2';
import { Telnet } from 'telnet-client';
import { SerialPort } from 'serialport';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { decryptSecret } from './crypto.js';
import { splitCommandLines } from './vendorTemplates.js';

const defaultTimeout = 20000;
const defaultBackupCommands = [
  'show running-config',
  'display current-configuration',
  'show configuration',
  '/export'
];
const serialPortLocks = new Map();
const serialSessions = new Map();
const serialSessionIdleMs = 120000;
const maxSerialChunk = 12000;
const maxSerialTranscript = 48000;
const plinkPathCandidates = [
  'C:\\Program Files\\PuTTY\\plink.exe',
  'C:\\Program Files (x86)\\PuTTY\\plink.exe'
];

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function findPlinkPath() {
  return plinkPathCandidates.find((candidate) => existsSync(candidate)) || null;
}

async function withSerialPortLock(path, task) {
  const key = String(path || '').toUpperCase();
  const previous = serialPortLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  serialPortLocks.set(key, previous.then(() => current));
  await previous;
  try {
    return await task();
  } finally {
    release();
    if (serialPortLocks.get(key) === current) {
      serialPortLocks.delete(key);
    }
  }
}

function closeSerialPort(port) {
  return new Promise((resolve) => {
    if (!port?.isOpen) {
      resolve();
      return;
    }
    port.close(() => resolve());
  });
}

async function destroySerialSession(session) {
  if (!session) return;
  clearTimeout(session.idleTimer);
  session.closed = true;
  if (serialSessions.get(session.key) === session) {
    serialSessions.delete(session.key);
  }
  await closeSerialPort(session.port);
}

function scheduleSerialSessionClose(session) {
  clearTimeout(session.idleTimer);
  session.idleTimer = setTimeout(() => {
    destroySerialSession(session).catch(() => null);
  }, serialSessionIdleMs);
}

function notifySerialWaiters(session) {
  for (const waiter of [...session.waiters]) {
    try {
      waiter();
    } catch {}
  }
}

async function getSerialSession(path, baudRate) {
  const key = String(path || '').toUpperCase();
  const existing = serialSessions.get(key);

  if (existing && !existing.closed && existing.port?.isOpen && existing.baudRate === baudRate) {
    clearTimeout(existing.idleTimer);
    existing.lastUsedAt = Date.now();
    return existing;
  }

  if (existing) {
    await destroySerialSession(existing);
  }

  const port = new SerialPort({
    path,
    baudRate,
    autoOpen: false
  });

  const session = {
    key,
    path,
    baudRate,
    port,
    buffer: '',
    waiters: new Set(),
    idleTimer: null,
    closed: false,
    lastUsedAt: Date.now()
  };

  port.on('data', (chunk) => {
    session.buffer += chunk.toString();
    if (session.buffer.length > 120000) {
      session.buffer = session.buffer.slice(-80000);
    }
    session.lastUsedAt = Date.now();
    notifySerialWaiters(session);
  });

  port.on('error', () => {
    session.closed = true;
    serialSessions.delete(key);
    notifySerialWaiters(session);
  });

  port.on('close', () => {
    session.closed = true;
    serialSessions.delete(key);
    notifySerialWaiters(session);
  });

  await new Promise((resolve, reject) => {
    port.open((error) => {
      if (error) reject(error);
      else resolve();
    });
  });

  serialSessions.set(key, session);
  return session;
}

function waitForSerialState(session, startIndex, predicate, timeoutMs) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    let timer;

    const check = () => {
      const output = session.buffer.slice(startIndex);
      const state = cliState(output);
      if (predicate({ output, state })) {
        cleanup();
        resolve({ output, state });
        return;
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        cleanup();
        reject(new Error('Serial console timed out'));
      }
    };

    const wake = () => check();
    const cleanup = () => {
      clearTimeout(timer);
      session.waiters.delete(wake);
    };

    timer = setTimeout(() => {
      cleanup();
      reject(new Error('Serial console timed out'));
    }, timeoutMs);

    session.waiters.add(wake);
    check();
  });
}

export async function listSerialPorts() {
  const ports = await SerialPort.list();
  return ports.map((port) => ({
    path: port.path,
    manufacturer: port.manufacturer,
    serialNumber: port.serialNumber,
    friendlyName: port.friendlyName,
    pnpId: port.pnpId,
    locationId: port.locationId,
    vendorId: port.vendorId,
    productId: port.productId
  }));
}

export async function autoSelectSerialPort() {
  const ports = await listSerialPorts();
  const ranked = [...ports]
    .map((port) => ({
      ...port,
      score: serialPortScore(port)
    }))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return comNumber(b.path) - comNumber(a.path);
    });
  return ranked[0] || null;
}

function serialPortScore(port) {
  const haystack = [
    port.path,
    port.manufacturer,
    port.friendlyName,
    port.pnpId,
    port.locationId,
    port.vendorId,
    port.productId
  ].filter(Boolean).join(' ').toLowerCase();

  let score = 0;

  if (/usb serial|serial usb|usb-to-serial|usb serial port/.test(haystack)) score += 80;
  if (/ftdi|cp210|cp21|ch340|pl2303|prolific|silicon labs|uart|console|serial/.test(haystack)) score += 60;
  if (/usb/.test(haystack)) score += 25;
  if (/bluetooth|standard serial over bluetooth|virtual/.test(haystack)) score -= 80;
  if (/com\d+/i.test(port.path || '')) score += 10;

  return score;
}

function comNumber(path) {
  const match = String(path || '').match(/com(\d+)/i);
  return match ? Number(match[1]) : -1;
}

export async function runDeviceCommand(device, command) {
  if (device.protocol === 'ssh') return runSshCommand(device, command);
  if (device.protocol === 'telnet') return runTelnetCommand(device, command);
  if (device.protocol === 'serial') return runSerialCommand(device, command);
  throw new Error(`Unsupported protocol: ${device.protocol}`);
}

export async function sendDeviceInput(device, input) {
  if (device.protocol === 'serial') return sendSerialInput(device, input);
  return runDeviceCommand(device, input);
}

export async function testDeviceConnection(device) {
  if (device.protocol === 'ssh') return testSshConnection(device);
  if (device.protocol === 'telnet') return testTelnetConnection(device);
  if (device.protocol === 'serial') return testSerialConnection(device);
  throw new Error(`Unsupported protocol: ${device.protocol}`);
}

export async function checkDeviceReachability(device) {
  if (device.protocol === 'serial') return testSerialConnection(device);
  const host = device.ip_address || device.hostname;
  const port = device.port || (device.protocol === 'telnet' ? 23 : 22);
  if (!host || !port) {
    throw new Error('Missing host or port for reachability check');
  }
  return testTcpPort(host, port);
}

export async function backupDeviceConfig(device) {
  const profile = device.backupProfile || {};
  const pagingCommands = splitCommandLines(profile.paging_commands);
  const profileCommands = splitCommandLines(profile.backup_commands);
  const customCommand = device.backup_command && device.backup_command !== 'show running-config'
    ? [device.backup_command]
    : [];
  const commands = profileCommands.length ? profileCommands : customCommand.length ? customCommand : defaultBackupCommands;
  let lastError;
  for (const command of commands) {
    try {
      const sequence = [...pagingCommands, command];
      const output = sequence.length > 1
        ? await runDeviceCommandSequence(device, sequence)
        : await runDeviceCommand(device, command);
      if (looksLikeAuthPrompt(output)) {
        throw new Error('Authentication failed or device is still waiting for password');
      }
      if (looksLikeConfig(output)) return output;
      lastError = new Error(`Command did not return config: ${command}`);
    } catch (error) {
      if (canUsePlinkBackupFallback(device, error)) {
        try {
          const output = await runPlinkBackupCapture(device, command);
          if (looksLikeConfig(output)) return output;
          lastError = new Error(`Command did not return config: ${command}`);
          continue;
        } catch (fallbackError) {
          lastError = fallbackError;
          continue;
        }
      }
      lastError = error;
    }
  }
  throw lastError || new Error('No backup command worked for this device');
}

function looksLikeConfig(output) {
  const text = String(output || '').trim();
  if (text.length < 20) return false;
  if (looksLikeAuthPrompt(text)) return false;
  const hasConfigShape = /(building configuration|current configuration|hostname|interface|vlan|router|ip address|system-view|set system|\/interface|^version\s)/im.test(text);
  if (!hasConfigShape && /invalid|unknown command|incomplete command|ambiguous command|syntax error|not found/i.test(text)) {
    return false;
  }
  return hasConfigShape;
}

function looksLikeAuthPrompt(output) {
  const text = stripAnsi(output).replace(/\r/g, '');
  const trimmed = text.trim();
  if (!trimmed) return false;

  const head = trimmed
    .split('\n')
    .slice(0, 6)
    .join('\n')
    .trim();
  const tail = trimmed
    .split('\n')
    .slice(-6)
    .join('\n')
    .trim();

  const authBlockPattern = /^(user access verification\s*)?(username|login|password)\s*:?\s*$/im;
  const failurePattern = /(authentication failed|access denied|login invalid|login incorrect|bad passwords?|invalid password)/i;
  const promptOnlyPattern = /^(user access verification[\s\S]*)?(username|login|password)\s*:?\s*$/i;

  if (failurePattern.test(trimmed)) return true;
  if (promptOnlyPattern.test(head)) return true;
  if (promptOnlyPattern.test(tail)) return true;
  if (!looksLikeConfigShape(trimmed) && authBlockPattern.test(head)) return true;
  if (!looksLikeConfigShape(trimmed) && authBlockPattern.test(tail)) return true;
  return false;
}

function looksLikeConfigShape(text) {
  return /(building configuration|current configuration|hostname|interface|vlan|router|ip address|system-view|set system|\/interface|^version\s)/im.test(text);
}

function extractCliErrors(output) {
  const text = stripAnsi(output).replace(/\r/g, '');
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => (
      /^% ?invalid input/i.test(line) ||
      /^% ?incomplete command/i.test(line) ||
      /^% ?ambiguous command/i.test(line) ||
      /unknown command/i.test(line) ||
      /syntax error/i.test(line) ||
      /command rejected/i.test(line) ||
      /^error:/i.test(line)
    ));
}

function ensureRestoreSucceeded(output) {
  const errors = extractCliErrors(output);
  if (!errors.length) return output;
  throw new Error(`Restore failed: ${errors[0]}`);
}

export async function runDeviceCommandSequence(device, commands) {
  if (device.protocol === 'ssh') return runSshCommandSequence(device, commands);
  if (device.protocol === 'telnet') return runTelnetCommandSequence(device, commands);
  if (device.protocol === 'serial') return runSerialCommandSequence(device, commands);
  throw new Error(`Unsupported protocol: ${device.protocol}`);
}

export async function restoreDeviceConfig(device, config) {
  const lines = config.split(/\r?\n/).filter((line) => line.trim());
  let output;
  if (device.protocol === 'ssh') output = await restoreOverSsh(device, lines);
  else if (device.protocol === 'telnet') output = await restoreOverTelnet(device, lines);
  else if (device.protocol === 'serial') output = await restoreOverSerial(device, lines);
  else throw new Error(`Unsupported protocol: ${device.protocol}`);
  return ensureRestoreSucceeded(output);
}

function sshConnectionConfig(device) {
  const password = loginPassword(device);
  return {
    host: device.ip_address || device.hostname,
    port: device.port || 22,
    username: device.username,
    password,
    readyTimeout: defaultTimeout,
    tryKeyboard: true,
    authHandler: ['none', 'keyboard-interactive', 'password'],
    algorithms: {
      kex: [
        'curve25519-sha256',
        'curve25519-sha256@libssh.org',
        'ecdh-sha2-nistp256',
        'ecdh-sha2-nistp384',
        'ecdh-sha2-nistp521',
        'diffie-hellman-group-exchange-sha256',
        'diffie-hellman-group14-sha256',
        'diffie-hellman-group14-sha1',
        'diffie-hellman-group-exchange-sha1',
        'diffie-hellman-group1-sha1'
      ],
      serverHostKey: [
        'rsa-sha2-512',
        'rsa-sha2-256',
        'ssh-rsa',
        'ecdsa-sha2-nistp256',
        'ecdsa-sha2-nistp384',
        'ecdsa-sha2-nistp521',
        'ssh-dss'
      ],
      cipher: [
        'aes128-gcm',
        'aes256-gcm',
        'aes128-ctr',
        'aes192-ctr',
        'aes256-ctr',
        'aes128-cbc',
        '3des-cbc'
      ],
      hmac: [
        'hmac-sha2-256',
        'hmac-sha2-512',
        'hmac-sha1'
      ]
    }
  };
}

function sshEnablePassword(device) {
  return device.enablePassword || decryptSecret(device.enable_password_cipher) || device.password || decryptSecret(device.password_cipher);
}

function loginPassword(device) {
  return device.password || decryptSecret(device.password_cipher) || '';
}

function attachSshAuthHandlers(conn, device) {
  conn.on('keyboard-interactive', (name, instructions, instructionsLang, prompts, finish) => {
    void name;
    void instructions;
    void instructionsLang;
    const password = loginPassword(device);
    const answers = Array.isArray(prompts) ? prompts.map(() => password) : [password];
    finish(answers);
  });
}

function looksLikeAmbiguousSshDisconnect(error) {
  const message = String(error?.message || '').trim();
  return error?.code === 2 && !message;
}

function normalizeSshError(error) {
  if (looksLikeAmbiguousSshDisconnect(error)) {
    return new Error('SSH authentication failed or the device closed the session during login. Verify username/password and SSH login mode.');
  }
  return error;
}

async function testTcpPort(host, port, timeout = 4000) {
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    let settled = false;

    const finish = (error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (error) reject(error);
      else resolve(true);
    };

    socket.setTimeout(timeout);
    socket.once('connect', () => finish());
    socket.once('timeout', () => finish(new Error(`TCP port ${port} timed out`)));
    socket.once('error', (error) => finish(error));
    socket.connect(port, host);
  });
}

function stripAnsi(value) {
  return String(value || '').replace(/\u001b\[[0-9;]*[A-Za-z]/g, '');
}

function stripTerminalNoise(value) {
  return stripAnsi(value)
    .replace(/\x08+/g, '')
    .replace(/ --More--\s*/gi, '')
    .replace(//g, '')
    .replace(/\r/g, '');
}

function extractPrompt(cleanedOutput) {
  const text = stripAnsi(cleanedOutput).replace(/\r/g, '');
  const lines = text
    .split('\n')
    .map((line) => line.trimEnd())
    .filter(Boolean);

  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    if (/\(config[^\)]*\)#\s*$/i.test(line)) return line;
    if (/[>#]\s*$/i.test(line)) return line;
  }

  const tail = text.slice(-300);
  const promptMatches = [...tail.matchAll(/([^\r\n]*?(?:\(config[^\)]*\)#|[>#]))\s*$/gim)];
  return promptMatches.length ? promptMatches[promptMatches.length - 1][1].trimEnd() : '';
}

function cliState(output) {
  const cleaned = stripAnsi(output);
  const lines = cleaned
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter(Boolean);
  const lastLine = lines[lines.length - 1] || '';
  const tail = cleaned.slice(-160).trimEnd();
  const prompt = extractPrompt(cleaned);

  if (/(username|login)\s*:?\s*$/i.test(lastLine)) {
    return { type: 'username', value: lastLine };
  }
  if (/password\s*:?\s*$/i.test(lastLine)) {
    return { type: 'password', value: lastLine };
  }
  if (/[>#]\s*$/.test(lastLine)) {
    return { type: 'prompt', value: lastLine };
  }
  if (/(username|login)\s*:?\s*$/i.test(tail)) {
    return { type: 'username', value: tail };
  }
  if (/password\s*:?\s*$/i.test(tail)) {
    return { type: 'password', value: tail };
  }
  if (prompt) {
    return { type: 'prompt', value: prompt };
  }
  return { type: 'other', value: lastLine };
}

function promptState(output) {
  const state = cliState(output);
  if (state.type === 'prompt' || state.type === 'password') return state;
  return { type: 'other', value: state.value };
}

function promptMode(prompt) {
  const text = String(prompt || '').trim();
  if (/\(config[^\)]*\)#\s*$/i.test(text)) return 'config';
  if (/#\s*$/i.test(text)) return 'privileged';
  if (/>\s*$/i.test(text)) return 'user';
  return 'unknown';
}

function isEnterConfigCommand(command) {
  return /^(configure terminal|conf t|system-view|configure)\b/i.test(String(command || '').trim());
}

function isExecModeCommand(command) {
  return /^(show|display|terminal length|write memory|copy\b|ping\b|traceroute\b|dir\b|more\b|reload\b|save\b|commit\b)/i.test(String(command || '').trim());
}

function nextCommandForPrompt(prompt, commands) {
  while (commands.length) {
    const next = String(commands[0] || '').trim();
    const mode = promptMode(prompt);

    if (mode === 'config' && isEnterConfigCommand(next)) {
      commands.shift();
      continue;
    }

    if (mode === 'config' && isExecModeCommand(next)) {
      return 'end';
    }

    if (mode === 'user' && isExecModeCommand(next) && !/^(show|display|ping|traceroute)\b/i.test(next)) {
      return 'enable';
    }

    return commands.shift();
  }

  return null;
}

async function runSshConversation(device, commands, { autoEnable = true, finalWaitMs = 1500 } = {}) {
  return new Promise((resolve, reject) => {
    const conn = new SshClient();
    let output = '';
    let stage = autoEnable ? 'await-initial' : 'run-commands';
    const pendingCommands = [...commands];
    let settled = false;
    const enablePassword = sshEnablePassword(device);
    let idleTimer;
    let failTimer;
    let currentPrompt = '';

    function finish(error) {
      if (settled) return;
      settled = true;
      clearTimeout(idleTimer);
      clearTimeout(failTimer);
      conn.end();
      if (error) reject(error);
      else resolve(output.trim());
    }

    function armIdle(stream, ms = finalWaitMs) {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        stream.end('exit\n');
        finish();
      }, ms);
    }

    function sendNext(stream) {
      const next = nextCommandForPrompt(currentPrompt, pendingCommands);
      if (!next) {
        stage = 'await-finish';
        armIdle(stream);
        return;
      }
      stream.write(`${next}\n`);
      stage = /^enable$/i.test(next) ? 'await-enable-password-or-prompt' : 'await-command';
    }

    attachSshAuthHandlers(conn, device);

    conn
      .on('ready', () => {
        conn.shell({ term: 'vt100' }, (err, stream) => {
          if (err) {
            finish(err);
            return;
          }
          failTimer = setTimeout(() => finish(new Error('SSH shell timed out')), defaultTimeout + 25000);
          stream.on('data', (data) => {
            output += data.toString();
            const state = promptState(output);

            if (stage === 'await-initial' && state.type === 'password' && enablePassword) {
              stream.write(`${enablePassword}\n`);
              stage = 'await-enable';
              return;
            }

            if (stage === 'await-initial' && state.type === 'prompt') {
              currentPrompt = state.value;
              if (state.value.endsWith('>') && enablePassword) {
                stream.write('enable\n');
                stage = 'await-enable-password';
                return;
              }
              stage = 'run-commands';
              sendNext(stream);
              return;
            }

            if ((stage === 'await-enable-password' || stage === 'await-enable-password-or-prompt') && state.type === 'password') {
              stream.write(`${enablePassword}\n`);
              stage = 'await-enable';
              return;
            }

            if (stage === 'await-enable' && state.type === 'prompt') {
              currentPrompt = state.value;
              stage = 'run-commands';
              sendNext(stream);
              return;
            }

            if (stage === 'await-command' && state.type === 'prompt') {
              currentPrompt = state.value;
              stage = 'run-commands';
              sendNext(stream);
              return;
            }

            if (stage === 'await-finish' && state.type === 'prompt') {
              currentPrompt = state.value;
              armIdle(stream, 500);
            }
          });
          stream.stderr?.on('data', (data) => {
            output += data.toString();
          });
        });
      })
      .on('error', (error) => finish(normalizeSshError(error)))
      .connect(sshConnectionConfig(device));
  });
}

async function testSshConnection(device) {
  return new Promise((resolve, reject) => {
    const conn = new SshClient();
    const timer = setTimeout(() => {
      conn.end();
      reject(new Error('SSH connection timed out'));
    }, 6000);
    attachSshAuthHandlers(conn, device);
    conn
      .on('ready', () => {
        clearTimeout(timer);
        conn.end();
        resolve(true);
      })
      .on('error', async (error) => {
        clearTimeout(timer);
        if (looksLikeAmbiguousSshDisconnect(error)) {
          try {
            await testTcpPort(device.ip_address || device.hostname, device.port || 22);
            resolve(true);
            return;
          } catch {}
        }
        reject(normalizeSshError(error));
      })
      .connect({ ...sshConnectionConfig(device), readyTimeout: 6000 });
  });
}

async function runSshCommand(device, command) {
  return runSshConversation(device, [command], { autoEnable: true, finalWaitMs: 1200 });
}

async function runSshCommandSequence(device, commands) {
  return runSshConversation(device, commands, { autoEnable: true, finalWaitMs: 2500 });
}

async function restoreOverSsh(device, lines) {
  return runSshConversation(
    device,
    [device.restore_mode_command || 'configure terminal', ...lines, device.save_command || 'write memory'],
    { autoEnable: true, finalWaitMs: 2500 }
  );
}

async function testTelnetConnection(device) {
  const connection = new Telnet();
  await connection.connect(telnetConnectionParams(device, 6000));
  connection.end();
  return true;
}

async function runTelnetCommand(device, command) {
  const output = await runTelnetConversation(device, [command], { timeout: defaultTimeout + 8000 });
  const text = String(output).trim();
  if (looksLikeAuthPrompt(text)) {
    throw new Error('Authentication failed or Telnet session is still waiting for password');
  }
  return text;
}

async function runTelnetCommandSequence(device, commands) {
  const output = await runTelnetConversation(device, commands, { timeout: defaultTimeout + 12000 });
  const text = output.trim();
  if (looksLikeAuthPrompt(text)) {
    throw new Error('Authentication failed or Telnet session is still waiting for password');
  }
  return text;
}

async function restoreOverTelnet(device, lines) {
  return runTelnetConversation(
    device,
    [device.restore_mode_command || 'configure terminal', ...lines, device.save_command || 'write memory'],
    { timeout: defaultTimeout + 12000 }
  );
}

function telnetConnectionParams(device, timeout) {
  return {
    host: device.ip_address || device.hostname,
    port: device.port || 23,
    username: device.username || '',
    password: loginPassword(device),
    loginPrompt: /(username|login)[: ]*$/i,
    passwordPrompt: /password[: ]*$/i,
    failedLoginMatch: /(authentication failed|access denied|login invalid|login incorrect|bad passwords?|invalid password)/i,
    shellPrompt: /(?:\(config[^\)]*\))?[#>$]\s*$/i,
    pageSeparator: /--More--|---- More ----|More: <space>/i,
    timeout,
    execTimeout: Math.max(timeout, 8000),
    negotiationMandatory: true,
    stripShellPrompt: false
  };
}

function canUsePlinkFallback(device, error) {
  return process.platform === 'win32'
    && device?.protocol === 'ssh'
    && Boolean(findPlinkPath())
    && /SSH authentication failed|closed the session during login/i.test(String(error?.message || ''));
}

function canUsePlinkBackupFallback(device, error) {
  return canUsePlinkFallback(device, error) || (
    process.platform === 'win32'
    && device?.protocol === 'ssh'
    && Boolean(findPlinkPath())
    && /Server refused to start a shell\/command/i.test(String(error?.message || ''))
  );
}

async function runPlinkBackupCapture(device, command) {
  const plinkPath = findPlinkPath();
  if (!plinkPath) {
    throw new Error('PuTTY plink was not found for SSH fallback');
  }

  return new Promise((resolve, reject) => {
    const password = loginPassword(device);
    const args = [
      '-ssh',
      '-batch',
      '-l',
      device.username || '',
      '-pw',
      password,
      '-P',
      String(device.port || 22),
      device.ip_address || device.hostname
    ];
    const child = spawn(plinkPath, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '';
    let stderr = '';
    let settled = false;

    function finish(error) {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch {}
      if (!error && looksLikeConfig(output)) {
        resolve(output.trim());
        return;
      }
      reject(error || new Error(stderr.trim() || 'SSH backup capture failed'));
    }

    child.stdout.on('data', (data) => {
      const raw = data.toString();
      output += stripTerminalNoise(raw);
      if (/--More--/i.test(raw)) {
        child.stdin.write(' ');
      }
    });

    child.stderr.on('data', (data) => {
      stderr += data.toString();
    });

    child.on('error', (error) => finish(error));
    child.on('close', () => finish());

    setTimeout(() => child.stdin.write('enable\n'), 1200);
    setTimeout(() => child.stdin.write(`${command}\n`), 2200);
    for (let index = 0; index < 120; index += 1) {
      setTimeout(() => {
        try { child.stdin.write(' '); } catch {}
      }, 3200 + index * 120);
    }
    setTimeout(() => {
      try { child.stdin.write('exit\n'); } catch {}
      try { child.stdin.write('quit\n'); } catch {}
    }, 14500);
    setTimeout(() => finish(), 17500);
  });
}


async function runTelnetSend(connection, command, timeout) {
  return connection.send(command, {
    waitFor: /(?:\(config[^\)]*\))?[#>$]\s*$/i,
    timeout
  });
}

async function runTelnetConversation(device, commands, { timeout } = {}) {
  const connection = new Telnet();
  const params = telnetConnectionParams(device, timeout || defaultTimeout);
  const enablePassword = sshEnablePassword(device) || loginPassword(device);
  let output = '';

  await connection.connect(params);
  try {
    if (enablePassword) {
      const enableResponse = await connection.send('enable', {
        waitFor: /password[: ]*$|(?:\(config[^\)]*\))?[#>$]\s*$/i,
        timeout: 5000
      });
      output += `\n${enableResponse}`;
      if (/password[: ]*$/i.test(String(enableResponse || '').trim())) {
        const elevated = await connection.send(enablePassword, {
          waitFor: /[#]\s*$/i,
          timeout: 5000
        });
        output += `\n${elevated}`;
      }
    }

    for (const command of commands) {
      output += `\n${await runTelnetSend(connection, command, timeout || defaultTimeout + 8000)}`;
    }
  } finally {
    connection.end();
  }

  return output.trim();
}

async function testSerialConnection(device) {
  const selected = device.serial_path ? { path: device.serial_path } : await autoSelectSerialPort();
  if (!selected?.path) throw new Error('No serial port found');
  await withSerialPortLock(selected.path, async () => {
    await runSerialConversation(device, [], { autoEnable: true, finalWaitMs: 600, loginOnly: true, selectedPath: selected.path });
  });
  return true;
}

async function runSerialCommand(device, command) {
  const selected = device.serial_path ? { path: device.serial_path } : await autoSelectSerialPort();
  if (!selected?.path) throw new Error('No serial port found');
  return withSerialPortLock(selected.path, () => runSerialConversation(device, [command], { autoEnable: true, finalWaitMs: 1200, selectedPath: selected.path }));
}

async function runSerialCommandSequence(device, commands) {
  const selected = device.serial_path ? { path: device.serial_path } : await autoSelectSerialPort();
  if (!selected?.path) throw new Error('No serial port found');
  return withSerialPortLock(selected.path, () => runSerialConversation(device, commands, { autoEnable: true, finalWaitMs: 2200, selectedPath: selected.path }));
}

async function restoreOverSerial(device, lines) {
  const selected = device.serial_path ? { path: device.serial_path } : await autoSelectSerialPort();
  if (!selected?.path) throw new Error('No serial port found');
  return withSerialPortLock(
    selected.path,
    () => runSerialConversation(
      device,
      [device.restore_mode_command || 'configure terminal', ...lines, device.save_command || 'write memory'],
      { autoEnable: true, finalWaitMs: 4000, selectedPath: selected.path, timeoutMs: 120000, trackCommandErrors: true }
    )
  );
}

async function collectSerialOutputUntilIdle(session, startIndex, { idleMs = 900, totalMs = 8000 } = {}) {
  return new Promise((resolve) => {
    let idleTimer;
    let totalTimer;
    let finished = false;

    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(idleTimer);
      clearTimeout(totalTimer);
      session.waiters.delete(onData);
      resolve(session.buffer.slice(startIndex));
    };

    const armIdle = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(finish, idleMs);
    };

    const onData = () => {
      armIdle();
    };

    session.waiters.add(onData);
    totalTimer = setTimeout(finish, totalMs);
    armIdle();
  });
}

async function sendSerialInput(device, input) {
  const selected = device.serial_path ? { path: device.serial_path } : await autoSelectSerialPort();
  if (!selected?.path) throw new Error('No serial port found');
  return withSerialPortLock(selected.path, async () => {
    const baudRate = Number(device.baud_rate || 9600);
    const session = await getSerialSession(selected.path, baudRate);
    const port = session.port;
    const startIndex = session.buffer.length;
    if (!port.isOpen) throw new Error(`Serial port closed: ${selected.path}`);
    port.write(`${String(input || '')}\r\n`);
    const output = await collectSerialOutputUntilIdle(session, startIndex);
    scheduleSerialSessionClose(session);
    return output.trim();
  });
}

async function runSerialConversation(device, commands, { autoEnable = true, finalWaitMs = 1500, loginOnly = false, selectedPath, timeoutMs, trackCommandErrors = false } = {}) {
  const path = selectedPath || device.serial_path || (await autoSelectSerialPort())?.path;
  if (!path) throw new Error('No serial port found');
  const baudRate = Number(device.baud_rate || 9600);
  const session = await getSerialSession(path, baudRate);
  const port = session.port;
  const pendingCommands = [...commands];
  const username = String(device.username || '').trim();
  const password = loginPassword(device);
  const enablePassword = sshEnablePassword(device) || password;
  const commandTimeout = timeoutMs || (defaultTimeout + 15000);
  let cursor = session.buffer.length;
  let transcript = '';

  function appendTranscript(chunk) {
    if (!chunk) return;
    transcript += String(chunk);
    if (transcript.length > maxSerialTranscript) {
      transcript = transcript.slice(-maxSerialTranscript);
    }
  }

  function writeLine(value = '') {
    if (!port.isOpen) throw new Error(`Serial port closed: ${path}`);
    session.lastUsedAt = Date.now();
    port.write(`${value}\r\n`);
  }

  async function waitFor(predicate, ms = commandTimeout) {
    const result = await waitForSerialState(session, cursor, predicate, ms);
    appendTranscript(result.output.slice(-maxSerialChunk));
    cursor = session.buffer.length;
    return result;
  }

  async function waitForPrompt(ms = commandTimeout) {
    const { output, state } = await waitFor(({ state }) => state.type === 'prompt', ms);
    return { output, prompt: state.value };
  }

  async function waitForAuthOrPrompt(ms = commandTimeout) {
    const { output, state } = await waitFor(({ state }) => ['username', 'password', 'prompt'].includes(state.type), ms);
    return { output, state };
  }

  async function initializePrompt() {
    writeLine();
    let response = await waitForAuthOrPrompt(commandTimeout);

    if (response.state.type === 'password') {
      writeLine(password);
      response = await waitForAuthOrPrompt(commandTimeout);
    }

    if (response.state.type === 'username') {
      writeLine(username);
      response = await waitForAuthOrPrompt(commandTimeout);
    }

    if (response.state.type === 'password') {
      writeLine(password);
      response = await waitForPrompt(commandTimeout);
    }

    return response.prompt || response.state.value;
  }

  try {
    let currentPrompt = extractPrompt(session.buffer.slice(Math.max(0, session.buffer.length - 1000))) || await initializePrompt();

    if (autoEnable && promptMode(currentPrompt) === 'user' && enablePassword) {
      writeLine('enable');
      const response = await waitForAuthOrPrompt(commandTimeout);
      if (response.state.type === 'password') {
        writeLine(enablePassword);
        currentPrompt = (await waitForPrompt(commandTimeout)).prompt;
      } else {
        currentPrompt = response.state.value;
      }
    }

    if (loginOnly) {
      scheduleSerialSessionClose(session);
      return transcript.trim();
    }

    while (pendingCommands.length) {
      const next = nextCommandForPrompt(currentPrompt, pendingCommands);
      if (!next) break;
      writeLine(next);
      if (/^enable$/i.test(next)) {
        const response = await waitForAuthOrPrompt(commandTimeout);
        if (response.state.type === 'password') {
          writeLine(enablePassword);
          currentPrompt = (await waitForPrompt(commandTimeout)).prompt;
        } else {
          currentPrompt = response.state.value;
        }
        continue;
      }
      const commandResult = await waitForPrompt(commandTimeout);
      if (trackCommandErrors) {
        const errors = extractCliErrors(commandResult.output);
        if (errors.length) {
          throw new Error(`Restore failed on command "${next}": ${errors[0]}`);
        }
      }
      currentPrompt = commandResult.prompt;
    }

    await wait(finalWaitMs);
    scheduleSerialSessionClose(session);
    appendTranscript(session.buffer.slice(cursor).slice(-maxSerialChunk));
    return transcript.trim();
  } catch (error) {
    scheduleSerialSessionClose(session);
    throw error;
  }
}
