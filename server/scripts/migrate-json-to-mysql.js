import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';
import { getInstanceKey } from '../src/services/instance.js';

dotenv.config({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../.env') });

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dataFile = path.resolve(__dirname, '../data/app-data.json');
const instanceKey = getInstanceKey();

function nullable(value) {
  return value === undefined ? null : value;
}

async function loadJsonState() {
  const raw = await fs.readFile(dataFile, 'utf8');
  return JSON.parse(raw);
}

async function tableCount(connection, table) {
  const [rows] = await connection.query(`SELECT COUNT(*) AS total FROM ${table}`);
  return Number(rows[0]?.total || 0);
}

async function seedUsers(connection, state) {
  for (const user of state.users || []) {
    await connection.query(
      `INSERT INTO users
        (id, name, email, password_hash, role, phone, notes, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
        name = VALUES(name),
        email = VALUES(email),
        password_hash = VALUES(password_hash),
        role = VALUES(role),
        phone = VALUES(phone),
        notes = VALUES(notes),
        created_by = VALUES(created_by),
        created_at = VALUES(created_at),
        updated_at = VALUES(updated_at)`,
      [
        user.id,
        user.name,
        user.email,
        user.password_hash,
        user.role,
        nullable(user.phone),
        nullable(user.notes),
        nullable(user.created_by),
        user.created_at,
        user.updated_at || user.created_at
      ]
    );
  }
}

async function seedDevices(connection, state) {
  for (const device of state.devices || []) {
    await connection.query(
      `INSERT INTO devices
        (id, instance_key, name, hostname, ip_address, device_type, vendor, model, site, connection_source, protocol, port,
         serial_path, baud_rate, username, password_cipher, enable_password_cipher, backup_command,
         restore_mode_command, save_command, notes, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
        instance_key = VALUES(instance_key),
        name = VALUES(name),
        hostname = VALUES(hostname),
        ip_address = VALUES(ip_address),
        device_type = VALUES(device_type),
        vendor = VALUES(vendor),
        model = VALUES(model),
        site = VALUES(site),
        connection_source = VALUES(connection_source),
        protocol = VALUES(protocol),
        port = VALUES(port),
        serial_path = VALUES(serial_path),
        baud_rate = VALUES(baud_rate),
        username = VALUES(username),
        password_cipher = VALUES(password_cipher),
        enable_password_cipher = VALUES(enable_password_cipher),
        backup_command = VALUES(backup_command),
        restore_mode_command = VALUES(restore_mode_command),
        save_command = VALUES(save_command),
        notes = VALUES(notes),
        created_by = VALUES(created_by),
        created_at = VALUES(created_at),
        updated_at = VALUES(updated_at)`,
      [
        device.id,
        device.instance_key || instanceKey,
        device.name,
        nullable(device.hostname),
        nullable(device.ip_address),
        device.device_type,
        nullable(device.vendor),
        nullable(device.model),
        nullable(device.site),
        device.connection_source || 'server',
        device.protocol || 'ssh',
        device.port === '' ? null : nullable(device.port),
        nullable(device.serial_path),
        Number(device.baud_rate || 9600),
        nullable(device.username),
        nullable(device.password_cipher),
        nullable(device.enable_password_cipher),
        device.backup_command || 'show running-config',
        device.restore_mode_command || 'configure terminal',
        device.save_command || 'write memory',
        nullable(device.notes),
        nullable(device.created_by),
        device.created_at,
        device.updated_at || device.created_at
      ]
    );
  }
}

async function seedTemplates(connection, state) {
  for (const template of state.vendor_templates || []) {
    await connection.query(
      `INSERT INTO vendor_templates
        (id, name, vendor, device_type, paging_commands, backup_commands, restore_mode_command, save_command,
         notes, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
        name = VALUES(name),
        vendor = VALUES(vendor),
        device_type = VALUES(device_type),
        paging_commands = VALUES(paging_commands),
        backup_commands = VALUES(backup_commands),
        restore_mode_command = VALUES(restore_mode_command),
        save_command = VALUES(save_command),
        notes = VALUES(notes),
        created_by = VALUES(created_by),
        created_at = VALUES(created_at),
        updated_at = VALUES(updated_at)`,
      [
        template.id,
        template.name,
        template.vendor,
        template.device_type,
        nullable(template.paging_commands),
        template.backup_commands,
        nullable(template.restore_mode_command),
        nullable(template.save_command),
        nullable(template.notes),
        nullable(template.created_by),
        template.created_at,
        template.updated_at || template.created_at
      ]
    );
  }
}

async function seedBackups(connection, state) {
  for (const backup of state.config_backups || []) {
    await connection.query(
      `INSERT INTO config_backups
        (id, instance_key, device_id, content, content_hash, source, github_path, github_commit, notes, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
        instance_key = VALUES(instance_key),
        device_id = VALUES(device_id),
        content = VALUES(content),
        content_hash = VALUES(content_hash),
        source = VALUES(source),
        github_path = VALUES(github_path),
        github_commit = VALUES(github_commit),
        notes = VALUES(notes),
        created_by = VALUES(created_by),
        created_at = VALUES(created_at)`,
      [
        backup.id,
        backup.instance_key || instanceKey,
        backup.device_id,
        backup.content,
        backup.content_hash,
        backup.source || 'device',
        nullable(backup.github_path),
        nullable(backup.github_commit),
        nullable(backup.notes),
        nullable(backup.created_by),
        backup.created_at
      ]
    );
  }
}

async function seedActions(connection, state) {
  for (const action of state.device_actions || []) {
    await connection.query(
      `INSERT INTO device_actions
        (id, instance_key, device_id, user_id, action, status, message, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
        instance_key = VALUES(instance_key),
        device_id = VALUES(device_id),
        user_id = VALUES(user_id),
        action = VALUES(action),
        status = VALUES(status),
        message = VALUES(message),
        created_at = VALUES(created_at)`,
      [
        action.id,
        action.instance_key || instanceKey,
        nullable(action.device_id),
        nullable(action.user_id),
        action.action,
        action.status,
        nullable(action.message),
        action.created_at
      ]
    );
  }
}

async function alignAutoIncrement(connection, table, nextId) {
  if (!nextId || Number(nextId) < 1) return;
  await connection.query(`ALTER TABLE ${table} AUTO_INCREMENT = ?`, [Number(nextId)]);
}

async function main() {
  const state = await loadJsonState();
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'netconfig_backup',
    multipleStatements: true
  });

  try {
    await connection.beginTransaction();

    if (await tableCount(connection, 'users') === 0) await seedUsers(connection, state);
    if (await tableCount(connection, 'devices') === 0) await seedDevices(connection, state);
    if (await tableCount(connection, 'config_backups') === 0) await seedBackups(connection, state);
    if (await tableCount(connection, 'device_actions') === 0) await seedActions(connection, state);
    if (await tableCount(connection, 'vendor_templates') === 0) await seedTemplates(connection, state);

    await alignAutoIncrement(connection, 'users', state.meta?.nextIds?.users);
    await alignAutoIncrement(connection, 'devices', state.meta?.nextIds?.devices);
    await alignAutoIncrement(connection, 'config_backups', state.meta?.nextIds?.config_backups);
    await alignAutoIncrement(connection, 'device_actions', state.meta?.nextIds?.device_actions);
    await alignAutoIncrement(connection, 'vendor_templates', state.meta?.nextIds?.vendor_templates);

    await connection.commit();
    console.log('JSON fallback data migrated to MySQL successfully.');
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    await connection.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
