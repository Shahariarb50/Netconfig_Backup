import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
import { getInstanceKey } from './services/instance.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });
const dataDir = path.resolve(__dirname, '../data');
const dataFile = path.join(dataDir, 'app-data.json');
const currentInstanceKey = getInstanceKey();

const seedTemplates = [
  { name: 'BDCOM Switch', vendor: 'BDCOM', device_type: 'switch', paging_commands: 'terminal length 0', backup_commands: 'show running-config\nshow startup-config\nshow configuration', restore_mode_command: 'configure terminal', save_command: 'write memory', notes: 'BDCOM devices usually use Cisco-like CLI. Add model-specific commands here if needed.' },
  { name: 'Cisco IOS', vendor: 'Cisco', device_type: 'any', paging_commands: 'terminal length 0', backup_commands: 'show running-config\nshow startup-config', restore_mode_command: 'configure terminal', save_command: 'write memory', notes: 'Cisco IOS style backup profile.' },
  { name: 'Cisco NX-OS', vendor: 'Cisco NX-OS', device_type: 'switch', paging_commands: 'terminal length 0', backup_commands: 'show running-config\nshow startup-config', restore_mode_command: 'configure terminal', save_command: 'copy running-config startup-config', notes: 'Cisco Nexus / NX-OS backup profile.' },
  { name: 'Arista EOS', vendor: 'Arista', device_type: 'switch', paging_commands: 'terminal length 0', backup_commands: 'show running-config\nshow startup-config', restore_mode_command: 'configure terminal', save_command: 'copy running-config startup-config', notes: 'Arista EOS profile.' },
  { name: 'Huawei VRP', vendor: 'Huawei', device_type: 'any', paging_commands: 'screen-length 0 temporary', backup_commands: 'display current-configuration', restore_mode_command: 'system-view', save_command: 'save', notes: 'Huawei VRP style backup profile.' },
  { name: 'HP Aruba AOS-Switch', vendor: 'Aruba', device_type: 'switch', paging_commands: 'no page', backup_commands: 'show running-config', restore_mode_command: 'configure terminal', save_command: 'write memory', notes: 'ArubaOS-Switch / HP ProCurve style profile.' },
  { name: 'HPE Comware', vendor: 'HPE Comware', device_type: 'switch', paging_commands: 'screen-length disable', backup_commands: 'display current-configuration', restore_mode_command: 'system-view', save_command: 'save force', notes: 'HPE Comware profile.' },
  { name: 'Juniper Junos', vendor: 'Juniper', device_type: 'any', paging_commands: 'set cli screen-length 0', backup_commands: 'show configuration', restore_mode_command: 'configure', save_command: 'commit', notes: 'Juniper Junos style backup profile.' },
  { name: 'MikroTik RouterOS', vendor: 'MikroTik', device_type: 'any', paging_commands: '/terminal pager disabled', backup_commands: '/export', restore_mode_command: '', save_command: '', notes: 'MikroTik RouterOS export profile.' },
  { name: 'H3C Comware', vendor: 'H3C', device_type: 'any', paging_commands: 'screen-length disable', backup_commands: 'display current-configuration', restore_mode_command: 'system-view', save_command: 'save force', notes: 'H3C/Comware style backup profile.' },
  { name: 'Ruijie RGOS', vendor: 'Ruijie', device_type: 'switch', paging_commands: 'terminal length 0', backup_commands: 'show running-config', restore_mode_command: 'configure terminal', save_command: 'write memory', notes: 'Ruijie RGOS profile.' },
  { name: 'ZTE Switch', vendor: 'ZTE', device_type: 'switch', paging_commands: 'terminal length 0', backup_commands: 'show running-config', restore_mode_command: 'configure terminal', save_command: 'write', notes: 'ZTE switch profile.' },
  { name: 'Fortinet FortiGate', vendor: 'Fortinet', device_type: 'firewall', paging_commands: 'config system console\nset output standard\nend', backup_commands: 'show full-configuration', restore_mode_command: 'config global', save_command: 'execute config-save', notes: 'FortiGate full-configuration backup profile.' },
  { name: 'Palo Alto PAN-OS', vendor: 'Palo Alto', device_type: 'firewall', paging_commands: 'set cli pager off', backup_commands: 'set cli config-output-format set\nshow config running', restore_mode_command: 'configure', save_command: 'commit', notes: 'Palo Alto PAN-OS backup profile.' },
  { name: 'Dell OS10', vendor: 'Dell', device_type: 'switch', paging_commands: 'terminal length 0', backup_commands: 'show running-configuration', restore_mode_command: 'configure terminal', save_command: 'write memory', notes: 'Dell EMC OS10 switch profile.' }
];

function seedTemplateKey(template) {
  return `${String(template.vendor || '').trim().toLowerCase()}::${String(template.device_type || 'any').trim().toLowerCase()}`;
}

function mergeSeedTemplatesIntoState(state) {
  const templates = Array.isArray(state.vendor_templates) ? state.vendor_templates : [];
  const existingKeys = new Set(templates.map(seedTemplateKey));
  let changed = false;

  for (const template of seedTemplates) {
    const key = seedTemplateKey(template);
    if (existingKeys.has(key)) continue;
    const createdAt = nowStamp();
    templates.push({
      id: nextId(state, 'vendor_templates'),
      ...template,
      created_by: null,
      created_at: createdAt,
      updated_at: createdAt
    });
    existingKeys.add(key);
    changed = true;
  }

  if (changed) {
    state.vendor_templates = templates;
  }

  return changed;
}

function nowStamp() {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function sortByCreatedDesc(items) {
  return [...items].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || b.id - a.id);
}

function instanceKeyFor(params = {}) {
  return String(params.instanceKey || currentInstanceKey);
}

function isSameInstance(record, params = {}) {
  return String(record?.instance_key || '') === instanceKeyFor(params);
}

function mapUserPublic(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    phone: user.phone,
    notes: user.notes,
    created_at: user.created_at
  };
}

function nextId(state, key) {
  const current = Number(state.meta?.nextIds?.[key] || 1);
  state.meta.nextIds[key] = current + 1;
  return current;
}

async function ensureState() {
  await fs.mkdir(dataDir, { recursive: true });
  try {
    await fs.access(dataFile);
  } catch {
    const createdAt = nowStamp();
    const state = {
      users: [],
      devices: [],
      config_backups: [],
      device_actions: [],
      vendor_templates: seedTemplates.map((template, index) => ({
        id: index + 1,
        ...template,
        created_by: null,
        created_at: createdAt,
        updated_at: createdAt
      })),
      meta: {
        nextIds: {
          users: 1,
          devices: 1,
          config_backups: 1,
          device_actions: 1,
          vendor_templates: seedTemplates.length + 1
        }
      }
    };
    await fs.writeFile(dataFile, JSON.stringify(state, null, 2), 'utf8');
  }
}

function normalizeStateForInstance(state) {
  let changed = false;
  if (mergeSeedTemplatesIntoState(state)) {
    changed = true;
  }
  for (const device of state.devices || []) {
    if (!device.instance_key) {
      device.instance_key = currentInstanceKey;
      changed = true;
    }
  }
  for (const backup of state.config_backups || []) {
    if (!backup.instance_key) {
      backup.instance_key = currentInstanceKey;
      changed = true;
    }
  }
  for (const action of state.device_actions || []) {
    if (!action.instance_key) {
      action.instance_key = currentInstanceKey;
      changed = true;
    }
  }
  return changed;
}

async function loadState() {
  await ensureState();
  const state = JSON.parse(await fs.readFile(dataFile, 'utf8'));
  if (normalizeStateForInstance(state)) {
    await fs.writeFile(dataFile, JSON.stringify(state, null, 2), 'utf8');
  }
  return state;
}

async function saveState(state) {
  await fs.writeFile(dataFile, JSON.stringify(state, null, 2), 'utf8');
}

function scopedDevices(state, params = {}) {
  return (state.devices || []).filter((device) => isSameInstance(device, params));
}

function scopedBackups(state, params = {}) {
  return (state.config_backups || []).filter((backup) => isSameInstance(backup, params));
}

function scopedActions(state, params = {}) {
  return (state.device_actions || []).filter((action) => isSameInstance(action, params));
}

function getLatestBackupForDevice(state, deviceId, params = {}) {
  return sortByCreatedDesc(scopedBackups(state, params).filter((backup) => backup.device_id === deviceId))[0] || null;
}

async function fallbackQuery(sql, params = {}) {
  const normalized = sql.replace(/\s+/g, ' ').trim();
  const lower = normalized.toLowerCase();
  const state = await loadState();

  if (lower === 'select 1') {
    return [{ ok: 1 }];
  }

  if (lower === 'select count(*) as total from users') {
    return [{ total: state.users.length }];
  }

  if (lower.startsWith('insert into users ')) {
    const createdAt = nowStamp();
    const user = {
      id: nextId(state, 'users'),
      name: params.name,
      email: params.email,
      password_hash: params.passwordHash,
      role: lower.includes('"admin"') || lower.includes("'admin'") ? 'admin' : (params.role || 'operator'),
      phone: params.phone ?? null,
      notes: params.notes ?? null,
      created_by: params.createdBy ?? null,
      created_at: createdAt,
      updated_at: createdAt
    };
    state.users.push(user);
    await saveState(state);
    return { insertId: user.id };
  }

  if (lower === 'select * from users where email = :email') {
    return state.users.filter((user) => user.email === params.email).map(clone);
  }

  if (lower === 'select * from users where id = :id') {
    return state.users.filter((user) => user.id === Number(params.id)).map(clone);
  }

  if (lower.includes('from users where id = :id')) {
    return state.users.filter((user) => user.id === Number(params.id)).map((user) => mapUserPublic(clone(user)));
  }

  if (lower === 'select id, name, email, role, phone, notes, created_at from users order by created_at desc') {
    return sortByCreatedDesc(state.users).map((user) => mapUserPublic(clone(user)));
  }

  if (lower.startsWith('update users set name = :name, email = :email, phone = :phone, notes = :notes where id = :id')) {
    const user = state.users.find((item) => item.id === Number(params.id));
    if (user) {
      user.name = params.name;
      user.email = params.email;
      user.phone = params.phone ?? null;
      user.notes = params.notes ?? null;
      user.updated_at = nowStamp();
      await saveState(state);
    }
    return { affectedRows: user ? 1 : 0 };
  }

  if (lower.startsWith('update users set password_hash = :passwordhash where id = :id')) {
    const user = state.users.find((item) => item.id === Number(params.id));
    if (user) {
      user.password_hash = params.passwordHash;
      user.updated_at = nowStamp();
      await saveState(state);
    }
    return { affectedRows: user ? 1 : 0 };
  }

  if (lower === 'delete from users where id = :id') {
    const userId = Number(params.id);
    const before = state.users.length;
    state.users = state.users.filter((user) => user.id !== userId);
    state.devices = state.devices.map((device) => device.created_by === userId ? { ...device, created_by: null } : device);
    state.vendor_templates = state.vendor_templates.map((template) => template.created_by === userId ? { ...template, created_by: null } : template);
    state.config_backups = state.config_backups.map((backup) => backup.created_by === userId ? { ...backup, created_by: null } : backup);
    state.device_actions = state.device_actions.map((action) => action.user_id === userId ? { ...action, user_id: null } : action);
    await saveState(state);
    return { affectedRows: before !== state.users.length ? 1 : 0 };
  }

  if (lower.includes('from devices d left join (')) {
    return scopedDevices(state, params)
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))
      .map((device) => {
        const latest = getLatestBackupForDevice(state, device.id, params);
        return {
          ...clone(device),
          last_backup_at: latest?.created_at || null,
          last_hash: latest?.content_hash || null
        };
      });
  }

  if (lower.includes('select * from devices where instance_key = :instancekey order by name asc')) {
    return scopedDevices(state, params).sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''))).map(clone);
  }

  if (lower === 'select * from devices order by name asc') {
    return scopedDevices(state, params).sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''))).map(clone);
  }

  if (lower.startsWith('select') && lower.includes('from devices where id = :id')) {
    return scopedDevices(state, params).filter((device) => device.id === Number(params.id)).map(clone);
  }

  if (lower.startsWith('insert into devices ')) {
    const createdAt = nowStamp();
    const device = {
      id: nextId(state, 'devices'),
      instance_key: instanceKeyFor(params),
      name: params.name,
      hostname: params.hostname ?? null,
      ip_address: params.ipAddress ?? null,
      device_type: params.deviceType ?? 'switch',
      vendor: params.vendor ?? null,
      model: params.model ?? null,
      site: params.site ?? null,
      protocol: params.protocol ?? 'ssh',
      port: params.port ?? null,
      connection_source: params.connectionSource ?? 'server',
      serial_path: params.serialPath ?? null,
      baud_rate: params.baudRate ?? 9600,
      snmp_enabled: params.snmpEnabled ? 1 : 0,
      snmp_community: params.snmpCommunity ?? null,
      snmp_port: params.snmpPort ?? 161,
      snmp_version: params.snmpVersion ?? '2c',
      username: params.username ?? null,
      password_cipher: params.passwordCipher ?? null,
      enable_password_cipher: params.enablePasswordCipher ?? null,
      backup_command: params.backupCommand ?? 'show running-config',
      restore_mode_command: params.restoreModeCommand ?? 'configure terminal',
      save_command: params.saveCommand ?? 'write memory',
      notes: params.notes ?? null,
      created_by: params.createdBy ?? null,
      created_at: createdAt,
      updated_at: createdAt
    };
    state.devices.push(device);
    await saveState(state);
    return { insertId: device.id };
  }

  if (lower.startsWith('update devices set ')) {
    const device = scopedDevices(state, params).find((item) => item.id === Number(params.id));
    if (device) {
      Object.assign(device, {
        name: params.name,
        hostname: params.hostname ?? null,
        ip_address: params.ipAddress ?? null,
        device_type: params.deviceType ?? 'switch',
        vendor: params.vendor ?? null,
        model: params.model ?? null,
        site: params.site ?? null,
        protocol: params.protocol ?? 'ssh',
        port: params.port ?? null,
        connection_source: params.connectionSource ?? 'server',
        serial_path: params.serialPath ?? null,
        baud_rate: params.baudRate ?? 9600,
        snmp_enabled: params.snmpEnabled ? 1 : 0,
        snmp_community: params.snmpCommunity ?? null,
        snmp_port: params.snmpPort ?? 161,
        snmp_version: params.snmpVersion ?? '2c',
        username: params.username ?? null,
        password_cipher: params.passwordCipher ?? null,
        enable_password_cipher: params.enablePasswordCipher ?? null,
        backup_command: params.backupCommand ?? 'show running-config',
        restore_mode_command: params.restoreModeCommand ?? 'configure terminal',
        save_command: params.saveCommand ?? 'write memory',
        notes: params.notes ?? null,
        updated_at: nowStamp()
      });
      await saveState(state);
    }
    return { affectedRows: device ? 1 : 0 };
  }

  if (lower.startsWith('delete from devices where id = :id')) {
    const deviceId = Number(params.id);
    const before = state.devices.length;
    state.devices = state.devices.filter((device) => !(device.id === deviceId && isSameInstance(device, params)));
    state.config_backups = state.config_backups.map((backup) => {
      if (backup.device_id === deviceId && isSameInstance(backup, params)) {
        return { ...backup, device_id: null };
      }
      return backup;
    });
    state.device_actions = state.device_actions.map((action) => action.device_id === deviceId && isSameInstance(action, params) ? { ...action, device_id: null } : action);
    await saveState(state);
    return { affectedRows: before !== state.devices.length ? 1 : 0 };
  }

  if (lower.startsWith('select id, name, vendor, device_type')) {
    return [...state.vendor_templates]
      .sort((a, b) => {
        const vendorCompare = String(a.vendor || '').localeCompare(String(b.vendor || ''));
        if (vendorCompare !== 0) return vendorCompare;
        const aAny = a.device_type === 'any' ? 1 : 0;
        const bAny = b.device_type === 'any' ? 1 : 0;
        if (aAny !== bAny) return aAny - bAny;
        return String(a.device_type || '').localeCompare(String(b.device_type || ''));
      })
      .map(clone);
  }

  if (lower === 'select * from vendor_templates where id = :id') {
    return state.vendor_templates.filter((template) => template.id === Number(params.id)).map(clone);
  }

  if (lower.includes('from vendor_templates where lower(vendor) = lower(:vendor)')) {
    return [...state.vendor_templates]
      .filter((template) => String(template.vendor || '').toLowerCase() === String(params.vendor || '').toLowerCase())
      .filter((template) => template.device_type === params.deviceType || template.device_type === 'any')
      .sort((a, b) => {
        const aScore = a.device_type === params.deviceType ? 0 : 1;
        const bScore = b.device_type === params.deviceType ? 0 : 1;
        if (aScore !== bScore) return aScore - bScore;
        return String(b.updated_at).localeCompare(String(a.updated_at));
      })
      .slice(0, 1)
      .map(clone);
  }

  if (lower.startsWith('insert into vendor_templates ')) {
    const duplicate = state.vendor_templates.find((template) => String(template.vendor).toLowerCase() === String(params.vendor).toLowerCase() && template.device_type === params.deviceType);
    if (duplicate) {
      const error = new Error('Duplicate vendor template');
      error.code = 'ER_DUP_ENTRY';
      throw error;
    }
    const createdAt = nowStamp();
    const template = {
      id: nextId(state, 'vendor_templates'),
      name: params.name,
      vendor: params.vendor,
      device_type: params.deviceType,
      paging_commands: params.pagingCommands ?? null,
      backup_commands: params.backupCommands,
      restore_mode_command: params.restoreModeCommand ?? null,
      save_command: params.saveCommand ?? null,
      notes: params.notes ?? null,
      created_by: params.createdBy ?? null,
      created_at: createdAt,
      updated_at: createdAt
    };
    state.vendor_templates.push(template);
    await saveState(state);
    return { insertId: template.id };
  }

  if (lower.startsWith('update vendor_templates set ')) {
    const template = state.vendor_templates.find((item) => item.id === Number(params.id));
    if (template) {
      Object.assign(template, {
        name: params.name,
        vendor: params.vendor,
        device_type: params.deviceType,
        paging_commands: params.pagingCommands ?? null,
        backup_commands: params.backupCommands,
        restore_mode_command: params.restoreModeCommand ?? null,
        save_command: params.saveCommand ?? null,
        notes: params.notes ?? null,
        updated_at: nowStamp()
      });
      await saveState(state);
    }
    return { affectedRows: template ? 1 : 0 };
  }

  if (lower === 'delete from vendor_templates where id = :id') {
    const before = state.vendor_templates.length;
    state.vendor_templates = state.vendor_templates.filter((template) => template.id !== Number(params.id));
    await saveState(state);
    return { affectedRows: before !== state.vendor_templates.length ? 1 : 0 };
  }

  if (lower.startsWith('insert into config_backups ')) {
    const createdAt = nowStamp();
    const backup = {
      id: nextId(state, 'config_backups'),
      instance_key: instanceKeyFor(params),
      device_id: params.deviceId == null ? null : Number(params.deviceId),
      snapshot_device_name: params.snapshotDeviceName ?? null,
      snapshot_ip_address: params.snapshotIpAddress ?? null,
      snapshot_vendor: params.snapshotVendor ?? null,
      snapshot_protocol: params.snapshotProtocol ?? null,
      content: params.content || '',
      content_hash: params.contentHash,
      source: params.source || 'device',
      github_path: null,
      github_commit: null,
      notes: params.notes ?? null,
      created_by: params.userId ?? null,
      created_at: createdAt
    };
    state.config_backups.push(backup);
    await saveState(state);
    return { insertId: backup.id };
  }

  if (lower.includes('select * from config_backups where id = :id')) {
    return scopedBackups(state, params).filter((backup) => backup.id === Number(params.id)).map(clone);
  }

  if (lower.startsWith('select b.*, (select count(*) from config_backups bx')) {
    const backup = scopedBackups(state, params).find((item) => item.id === Number(params.id));
    if (!backup) return [];
    const backupNo = scopedBackups(state, params).filter((item) => item.device_id === backup.device_id && item.id <= backup.id).length;
    return [{ ...clone(backup), backup_no: backupNo }];
  }

  if (lower.startsWith('select id, device_id, row_number() over (partition by device_id order by id asc) as backup_no')) {
    return scopedBackups(state, params)
      .filter((backup) => backup.device_id === Number(params.deviceId))
      .sort((a, b) => b.id - a.id)
      .map((backup) => ({
        id: backup.id,
        device_id: backup.device_id,
        backup_no: scopedBackups(state, params).filter((item) => item.device_id === backup.device_id && item.id <= backup.id).length,
        content_hash: backup.content_hash,
        source: backup.source,
        github_path: backup.github_path,
        github_commit: backup.github_commit,
        notes: backup.notes,
        created_at: backup.created_at
      }));
  }

  if (lower.startsWith('select b.id, b.device_id, row_number() over (partition by b.device_id order by b.id asc) as backup_no')) {
    return sortByCreatedDesc(scopedBackups(state, params))
      .slice(0, 200)
      .map((backup) => {
        const device = scopedDevices(state, params).find((item) => item.id === backup.device_id) || {};
        const user = state.users.find((item) => item.id === backup.created_by) || {};
        return {
          id: backup.id,
          device_id: backup.device_id,
          backup_no: scopedBackups(state, params).filter((item) => item.device_id === backup.device_id && item.id <= backup.id).length,
          device_name: device.name || backup.snapshot_device_name || 'Deleted device',
          ip_address: device.ip_address || backup.snapshot_ip_address || null,
          vendor: device.vendor || backup.snapshot_vendor || null,
          protocol: device.protocol || backup.snapshot_protocol || null,
          content_hash: backup.content_hash,
          source: backup.source,
          github_path: backup.github_path,
          github_commit: backup.github_commit,
          notes: backup.notes,
          created_at: backup.created_at,
          created_by_name: user.name || null
        };
      });
  }

  if (lower.startsWith('select b.*, d.name, d.ip_address, d.hostname from config_backups b left join devices d')) {
    const backup = scopedBackups(state, params).find((item) => item.id === Number(params.id));
    if (!backup) return [];
    const device = scopedDevices(state, params).find((item) => item.id === backup.device_id) || {};
    return [{
      ...clone(backup),
      name: device.name || backup.snapshot_device_name || null,
      ip_address: device.ip_address || backup.snapshot_ip_address || null,
      hostname: device.hostname || null
    }];
  }

  if (lower.startsWith('update config_backups set github_path = :path, github_commit = :commit where id = :id')) {
    const backup = scopedBackups(state, params).find((item) => item.id === Number(params.id));
    if (backup) {
      backup.github_path = params.path ?? null;
      backup.github_commit = params.commit ?? null;
      await saveState(state);
    }
    return { affectedRows: backup ? 1 : 0 };
  }

  if (lower.startsWith('delete from config_backups where id = :id')) {
    const before = state.config_backups.length;
    state.config_backups = state.config_backups.filter((backup) => !(backup.id === Number(params.id) && isSameInstance(backup, params)));
    await saveState(state);
    return { affectedRows: before !== state.config_backups.length ? 1 : 0 };
  }

  if (lower.startsWith('insert into device_actions ')) {
    const action = {
      id: nextId(state, 'device_actions'),
      instance_key: instanceKeyFor(params),
      device_id: params.deviceId == null ? null : Number(params.deviceId),
      user_id: params.userId == null ? null : Number(params.userId),
      action: params.action,
      status: params.status,
      message: params.message ?? null,
      created_at: nowStamp()
    };
    state.device_actions.push(action);
    await saveState(state);
    return { insertId: action.id };
  }

  if (lower.startsWith('select a.id, a.device_id, d.name as device_name')) {
    return sortByCreatedDesc(scopedActions(state, params))
      .slice(0, 200)
      .map((action) => {
        const device = scopedDevices(state, params).find((item) => item.id === action.device_id) || {};
        const user = state.users.find((item) => item.id === action.user_id) || {};
        return {
          ...clone(action),
          device_name: device.name || null,
          user_name: user.name || null
        };
      });
  }

  throw new Error(`Unsupported fallback query: ${normalized}`);
}

function shouldFallback(error) {
  return ['ECONNREFUSED', 'ER_ACCESS_DENIED_ERROR', 'ENOTFOUND', 'PROTOCOL_CONNECTION_LOST'].includes(error?.code);
}

let mysqlPool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'netconfig_backup',
  waitForConnections: true,
  connectionLimit: 10,
  namedPlaceholders: true
});

let usingFallback = false;
let setupPromise = null;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function ensureMysqlSetup() {
  if (setupPromise) return setupPromise;
  setupPromise = (async () => {
    const maxAttempts = Number(process.env.DB_CONNECT_RETRIES || 12);
    const retryDelayMs = Number(process.env.DB_CONNECT_RETRY_DELAY_MS || 1000);
    let lastError = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let connection;
      try {
        connection = await mysqlPool.getConnection();
        const statements = [
          'ALTER TABLE devices ADD COLUMN instance_key VARCHAR(120) NULL',
          'ALTER TABLE config_backups ADD COLUMN instance_key VARCHAR(120) NULL',
          'ALTER TABLE device_actions ADD COLUMN instance_key VARCHAR(120) NULL',
          'ALTER TABLE devices ADD COLUMN snmp_enabled TINYINT(1) NOT NULL DEFAULT 0',
          'ALTER TABLE devices ADD COLUMN snmp_community VARCHAR(255) NULL',
          'ALTER TABLE devices ADD COLUMN snmp_port INT NOT NULL DEFAULT 161',
          'ALTER TABLE devices ADD COLUMN snmp_version VARCHAR(16) NOT NULL DEFAULT "2c"',
          'ALTER TABLE config_backups ADD COLUMN snapshot_device_name VARCHAR(140) NULL',
          'ALTER TABLE config_backups ADD COLUMN snapshot_ip_address VARCHAR(64) NULL',
          'ALTER TABLE config_backups ADD COLUMN snapshot_vendor VARCHAR(80) NULL',
          'ALTER TABLE config_backups ADD COLUMN snapshot_protocol VARCHAR(32) NULL',
          'CREATE INDEX idx_devices_instance_key ON devices (instance_key)',
          'CREATE INDEX idx_backups_instance_key ON config_backups (instance_key)',
          'CREATE INDEX idx_actions_instance_key ON device_actions (instance_key)'
        ];

        for (const statement of statements) {
          try {
            await connection.query(statement);
          } catch (error) {
            if (!['ER_DUP_FIELDNAME', 'ER_DUP_KEYNAME'].includes(error.code)) throw error;
          }
        }

        await connection.query('UPDATE devices SET instance_key = ? WHERE instance_key IS NULL OR instance_key = ""', [currentInstanceKey]);
        await connection.query('UPDATE config_backups SET instance_key = ? WHERE instance_key IS NULL OR instance_key = ""', [currentInstanceKey]);
        await connection.query('UPDATE device_actions SET instance_key = ? WHERE instance_key IS NULL OR instance_key = ""', [currentInstanceKey]);
        await connection.query(`
          UPDATE config_backups b
          LEFT JOIN devices d ON d.id = b.device_id
          SET
            b.snapshot_device_name = COALESCE(b.snapshot_device_name, d.name),
            b.snapshot_ip_address = COALESCE(b.snapshot_ip_address, d.ip_address),
            b.snapshot_vendor = COALESCE(b.snapshot_vendor, d.vendor),
            b.snapshot_protocol = COALESCE(b.snapshot_protocol, d.protocol)
        `);
        await connection.query('ALTER TABLE devices MODIFY instance_key VARCHAR(120) NOT NULL');
        await connection.query('ALTER TABLE config_backups MODIFY instance_key VARCHAR(120) NOT NULL');
        await connection.query('ALTER TABLE device_actions MODIFY instance_key VARCHAR(120) NOT NULL');
        await connection.query('ALTER TABLE config_backups MODIFY device_id INT NULL');

        const [foreignKeys] = await connection.query(`
          SELECT CONSTRAINT_NAME
          FROM information_schema.KEY_COLUMN_USAGE
          WHERE TABLE_SCHEMA = DATABASE()
            AND TABLE_NAME = 'config_backups'
            AND COLUMN_NAME = 'device_id'
            AND REFERENCED_TABLE_NAME = 'devices'
        `);

        for (const row of foreignKeys) {
          await connection.query(`ALTER TABLE config_backups DROP FOREIGN KEY \`${row.CONSTRAINT_NAME}\``);
        }

        try {
          await connection.query('ALTER TABLE config_backups ADD CONSTRAINT fk_config_backups_device FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE SET NULL');
        } catch (error) {
          if (error.code !== 'ER_DUP_KEYNAME') throw error;
        }

        const templateSql = `
          INSERT INTO vendor_templates
            (name, vendor, device_type, paging_commands, backup_commands, restore_mode_command, save_command, notes)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE
            name = VALUES(name),
            paging_commands = VALUES(paging_commands),
            backup_commands = VALUES(backup_commands),
            restore_mode_command = VALUES(restore_mode_command),
            save_command = VALUES(save_command),
            notes = VALUES(notes)
        `;

        for (const template of seedTemplates) {
          await connection.query(templateSql, [
            template.name,
            template.vendor,
            template.device_type,
            template.paging_commands,
            template.backup_commands,
            template.restore_mode_command,
            template.save_command,
            template.notes
          ]);
        }
        return;
      } catch (error) {
        lastError = error;
        if (!shouldFallback(error) || attempt === maxAttempts) throw error;
        await sleep(retryDelayMs);
        continue;
      } finally {
        if (connection) connection.release();
      }
    }
    throw lastError;
  })().catch((error) => {
    setupPromise = null;
    throw error;
  });
  return setupPromise;
}

export const pool = {
  async query(sql, params = {}) {
    const rows = await query(sql, params);
    return [rows];
  }
};

export async function query(sql, params = {}) {
  if (!usingFallback && mysqlPool) {
    try {
      await ensureMysqlSetup();
      const [rows] = await mysqlPool.execute(sql, params);
      return rows;
    } catch (error) {
      if (!shouldFallback(error)) throw error;
      usingFallback = true;
      mysqlPool = null;
      console.warn(`MySQL unavailable (${error.code}); using local JSON datastore at ${dataFile}`);
    }
  }
  return fallbackQuery(sql, params);
}

export function isUsingFallback() {
  return usingFallback;
}
