import { Client as SshClient } from 'ssh2';
import { Telnet } from 'telnet-client';
import { SerialPort } from 'serialport';
import { ReadlineParser } from '@serialport/parser-readline';
import { decryptSecret } from './crypto.js';
import { splitCommandLines } from './vendorTemplates.js';

const defaultTimeout = 20000;
const defaultBackupCommands = [
  'show running-config',
  'display current-configuration',
  'show configuration',
  '/export'
];

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function listSerialPorts() {
  const ports = await SerialPort.list();
  return ports.map((port) => ({
    path: port.path,
    manufacturer: port.manufacturer,
    serialNumber: port.serialNumber,
    vendorId: port.vendorId,
    productId: port.productId
  }));
}

export async function autoSelectSerialPort() {
  const ports = await listSerialPorts();
  const preferred = ports.find((port) => /usb|serial|ch340|cp210|ftdi/i.test(
    `${port.path} ${port.manufacturer || ''}`
  ));
  return preferred || ports[0] || null;
}

export async function runDeviceCommand(device, command) {
  if (device.protocol === 'ssh') return runSshCommand(device, command);
  if (device.protocol === 'telnet') return runTelnetCommand(device, command);
  if (device.protocol === 'serial') return runSerialCommand(device, command);
  throw new Error(`Unsupported protocol: ${device.protocol}`);
}

export async function testDeviceConnection(device) {
  if (device.protocol === 'ssh') return testSshConnection(device);
  if (device.protocol === 'telnet') return testTelnetConnection(device);
  if (device.protocol === 'serial') return testSerialConnection(device);
  throw new Error(`Unsupported protocol: ${device.protocol}`);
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
      if (looksLikeConfig(output)) return output;
      lastError = new Error(`Command did not return config: ${command}`);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('No backup command worked for this device');
}

function looksLikeConfig(output) {
  const text = String(output || '').trim();
  if (text.length < 20) return false;
  const hasConfigShape = /(building configuration|current configuration|hostname|interface|vlan|router|ip address|system-view|set system|\/interface|^version\s)/im.test(text);
  if (!hasConfigShape && /invalid|unknown command|incomplete command|ambiguous command|syntax error|not found/i.test(text)) {
    return false;
  }
  return true;
}

export async function runDeviceCommandSequence(device, commands) {
  if (device.protocol === 'ssh') return runSshCommandSequence(device, commands);
  if (device.protocol === 'telnet') return runTelnetCommandSequence(device, commands);
  if (device.protocol === 'serial') return runSerialCommandSequence(device, commands);
  throw new Error(`Unsupported protocol: ${device.protocol}`);
}

export async function restoreDeviceConfig(device, config) {
  const lines = config.split(/\r?\n/).filter((line) => line.trim());
  if (device.protocol === 'ssh') return restoreOverSsh(device, lines);
  if (device.protocol === 'telnet') return restoreOverTelnet(device, lines);
  if (device.protocol === 'serial') return restoreOverSerial(device, lines);
  throw new Error(`Unsupported protocol: ${device.protocol}`);
}

function sshConnectionConfig(device) {
  return {
    host: device.ip_address || device.hostname,
    port: device.port || 22,
    username: device.username,
    password: device.password || decryptSecret(device.password_cipher),
    readyTimeout: defaultTimeout,
    tryKeyboard: true,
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

function promptState(output) {
  const lines = String(output || '')
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter(Boolean);
  const lastLine = lines[lines.length - 1] || '';
  if (/[>#]\s*$/.test(lastLine)) {
    return { type: 'prompt', value: lastLine };
  }
  if (/password\s*:?\s*$/i.test(lastLine)) {
    return { type: 'password', value: lastLine };
  }
  return { type: 'other', value: lastLine };
}

async function runSshConversation(device, commands, { autoEnable = true, finalWaitMs = 1500 } = {}) {
  return new Promise((resolve, reject) => {
    const conn = new SshClient();
    let output = '';
    let stage = autoEnable ? 'await-initial' : 'run-commands';
    let commandIndex = 0;
    let settled = false;
    const enablePassword = sshEnablePassword(device);
    let idleTimer;
    let failTimer;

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
      if (commandIndex >= commands.length) {
        stage = 'await-finish';
        armIdle(stream);
        return;
      }
      stream.write(`${commands[commandIndex]}\n`);
      commandIndex += 1;
      stage = 'await-command';
    }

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
              if (state.value.endsWith('>') && enablePassword) {
                stream.write('enable\n');
                stage = 'await-enable-password';
                return;
              }
              stage = 'run-commands';
              sendNext(stream);
              return;
            }

            if (stage === 'await-enable-password' && state.type === 'password') {
              stream.write(`${enablePassword}\n`);
              stage = 'await-enable';
              return;
            }

            if (stage === 'await-enable' && state.type === 'prompt') {
              stage = 'run-commands';
              sendNext(stream);
              return;
            }

            if (stage === 'await-command' && state.type === 'prompt') {
              stage = 'run-commands';
              sendNext(stream);
              return;
            }

            if (stage === 'await-finish' && state.type === 'prompt') {
              armIdle(stream, 500);
            }
          });
          stream.stderr?.on('data', (data) => {
            output += data.toString();
          });
        });
      })
      .on('error', finish)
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
    conn
      .on('ready', () => {
        clearTimeout(timer);
        conn.end();
        resolve(true);
      })
      .on('error', (error) => {
        clearTimeout(timer);
        reject(error);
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
  await connection.connect({
    host: device.ip_address || device.hostname,
    port: device.port || 23,
    username: device.username,
    password: device.password || decryptSecret(device.password_cipher),
    shellPrompt: /[#>$]\s*$/,
    timeout: 6000,
    negotiationMandatory: false
  });
  connection.end();
  return true;
}

async function runTelnetCommand(device, command) {
  const connection = new Telnet();
  const params = {
    host: device.ip_address || device.hostname,
    port: device.port || 23,
    username: device.username,
    password: device.password || decryptSecret(device.password_cipher),
    shellPrompt: /[#>$]\s*$/,
    timeout: defaultTimeout,
    negotiationMandatory: false
  };
  await connection.connect(params);
  const output = await connection.exec(command);
  connection.end();
  return String(output).trim();
}

async function runTelnetCommandSequence(device, commands) {
  const connection = new Telnet();
  const params = {
    host: device.ip_address || device.hostname,
    port: device.port || 23,
    username: device.username,
    password: device.password || decryptSecret(device.password_cipher),
    shellPrompt: /[#>$]\s*$/,
    timeout: defaultTimeout,
    negotiationMandatory: false
  };
  await connection.connect(params);
  let output = '';
  try {
    for (const command of commands) {
      output += `\n${await connection.exec(command)}`;
    }
  } finally {
    connection.end();
  }
  return output.trim();
}

async function restoreOverTelnet(device, lines) {
  const connection = new Telnet();
  await connection.connect({
    host: device.ip_address || device.hostname,
    port: device.port || 23,
    username: device.username,
    password: decryptSecret(device.password_cipher),
    shellPrompt: /[#>$]\s*$/,
    timeout: defaultTimeout,
    negotiationMandatory: false
  });
  let output = await connection.exec(device.restore_mode_command || 'configure terminal');
  for (const line of lines) {
    output += await connection.exec(line);
  }
  output += await connection.exec(device.save_command || 'write memory');
  connection.end();
  return String(output).trim();
}

async function testSerialConnection(device) {
  const selected = device.serial_path ? { path: device.serial_path } : await autoSelectSerialPort();
  if (!selected?.path) throw new Error('No serial port found');
  return new Promise((resolve, reject) => {
    const port = new SerialPort({
      path: selected.path,
      baudRate: Number(device.baud_rate || 9600),
      autoOpen: false
    });
    port.open((err) => {
      if (err) {
        reject(err);
        return;
      }
      port.close();
      resolve(true);
    });
  });
}

async function runSerialCommand(device, command) {
  const selected = device.serial_path ? { path: device.serial_path } : await autoSelectSerialPort();
  if (!selected?.path) throw new Error('No serial port found');
  return new Promise((resolve, reject) => {
    let output = '';
    const port = new SerialPort({
      path: selected.path,
      baudRate: Number(device.baud_rate || 9600),
      autoOpen: false
    });
    const parser = port.pipe(new ReadlineParser({ delimiter: '\n' }));
    const timer = setTimeout(() => {
      port.close();
      resolve(output.trim());
    }, defaultTimeout);
    parser.on('data', (line) => {
      output += `${line}\n`;
    });
    port.open((err) => {
      if (err) {
        clearTimeout(timer);
        reject(err);
        return;
      }
      port.write('\r\n');
      port.write(`${command}\r\n`);
    });
  });
}

async function runSerialCommandSequence(device, commands) {
  const selected = device.serial_path ? { path: device.serial_path } : await autoSelectSerialPort();
  if (!selected?.path) throw new Error('No serial port found');
  return new Promise((resolve, reject) => {
    let output = '';
    let index = 0;
    const port = new SerialPort({
      path: selected.path,
      baudRate: Number(device.baud_rate || 9600),
      autoOpen: false
    });
    const parser = port.pipe(new ReadlineParser({ delimiter: '\n' }));
    const timer = setTimeout(() => {
      port.close();
      resolve(output.trim());
    }, defaultTimeout + 10000);
    parser.on('data', (line) => {
      output += `${line}\n`;
    });
    function writeNext() {
      if (index >= commands.length) return;
      port.write(`${commands[index]}\r\n`);
      index += 1;
      setTimeout(writeNext, 700);
    }
    port.open((err) => {
      if (err) {
        clearTimeout(timer);
        reject(err);
        return;
      }
      port.write('\r\n');
      setTimeout(writeNext, 500);
    });
  });
}

async function restoreOverSerial(device, lines) {
  const selected = device.serial_path ? { path: device.serial_path } : await autoSelectSerialPort();
  if (!selected?.path) throw new Error('No serial port found');
  return new Promise((resolve, reject) => {
    let output = '';
    const port = new SerialPort({
      path: selected.path,
      baudRate: Number(device.baud_rate || 9600),
      autoOpen: false
    });
    const parser = port.pipe(new ReadlineParser({ delimiter: '\n' }));
    parser.on('data', (line) => {
      output += `${line}\n`;
    });
    port.open(async (err) => {
      if (err) {
        reject(err);
        return;
      }
      port.write(`${device.restore_mode_command || 'configure terminal'}\r\n`);
      for (const line of lines) {
        port.write(`${line}\r\n`);
        await wait(30);
      }
      port.write(`${device.save_command || 'write memory'}\r\n`);
      await wait(1500);
      port.close();
      resolve(output.trim());
    });
  });
}
