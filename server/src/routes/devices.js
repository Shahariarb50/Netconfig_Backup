import express from 'express';
import { query } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { encryptSecret } from '../services/crypto.js';
import { autoSelectSerialPort, checkDeviceReachability, listSerialPorts, testDeviceConnection } from '../services/deviceConnection.js';
import { audit } from '../services/audit.js';
import { withInstanceScope } from '../services/instance.js';
import { getSnmpOverview } from '../services/snmpService.js';

const router = express.Router();

router.use(requireAuth);

const deviceColumns = `
  id, name, hostname, ip_address, device_type, vendor, model, site, protocol, port,
  connection_source, serial_path, baud_rate, snmp_enabled, snmp_community, snmp_port, snmp_version,
  username, backup_command, restore_mode_command, save_command,
  notes, created_at, updated_at
`;

const deviceSelectColumns = deviceColumns
  .split(',')
  .map((column) => `d.${column.trim()}`)
  .join(', ');

function isValidIpv4(value) {
  const text = String(value || '').trim();
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(text)) return false;
  return text.split('.').every((part) => {
    const num = Number(part);
    return Number.isInteger(num) && num >= 0 && num <= 255;
  });
}

function normalizeConnectionSource(value) {
  void value;
  return 'server';
}

function normalizeBoolean(value) {
  if (typeof value === 'string') {
    return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
  }
  return Boolean(value);
}

router.get('/serial/ports/list', async (req, res) => {
  res.json(await listSerialPorts());
});

router.get('/serial/ports/auto', async (req, res) => {
  res.json(await autoSelectSerialPort());
});

router.get('/', async (req, res) => {
  const devices = await query(`
    SELECT ${deviceSelectColumns},
      b.created_at AS last_backup_at,
      b.content_hash AS last_hash
    FROM devices d
    LEFT JOIN (
      SELECT cb.*
      FROM config_backups cb
      INNER JOIN (
        SELECT device_id, MAX(id) AS id FROM config_backups WHERE instance_key = :instanceKey GROUP BY device_id
      ) latest ON latest.id = cb.id
    ) b ON b.device_id = d.id
    WHERE d.instance_key = :instanceKey
    ORDER BY d.name ASC
  `, withInstanceScope());
  res.json(devices);
});

router.get('/statuses', async (req, res) => {
  const devices = await query('SELECT * FROM devices WHERE instance_key = :instanceKey ORDER BY name ASC', withInstanceScope());
  const statuses = await Promise.all(devices.map(async (device) => {
    try {
      await testDeviceConnection(device);
      return {
        id: device.id,
        online: true,
        status: 'online',
        checkedAt: new Date().toISOString(),
        message: device.protocol === 'serial'
          ? `Serial connected: ${device.serial_path || 'auto-detect'}`
          : `${device.protocol.toUpperCase()} connected`
      };
    } catch (error) {
      try {
        await checkDeviceReachability(device);
        return {
          id: device.id,
          online: true,
          status: 'online',
          checkedAt: new Date().toISOString(),
          message: device.protocol === 'serial'
            ? 'Serial device is reachable but requires manual verification'
            : `${device.protocol.toUpperCase()} reachable, but authentication or login verification failed`
        };
      } catch {}
      return {
        id: device.id,
        online: false,
        status: 'offline',
        checkedAt: new Date().toISOString(),
        message: error.message
      };
    }
  }));
  res.json(statuses);
});

router.get('/:id', async (req, res) => {
  const rows = await query(`SELECT ${deviceColumns} FROM devices WHERE id = :id AND instance_key = :instanceKey`, withInstanceScope({ id: req.params.id }));
  if (!rows.length) return res.status(404).json({ message: 'Device not found' });
  res.json(rows[0]);
});

router.post('/', async (req, res) => {
  const payload = normalizeDevicePayload(req.body);
  if (!String(payload.name || '').trim()) {
    return res.status(400).json({ message: 'Device name is required' });
  }
  if (payload.protocol !== 'serial' && !String(payload.ipAddress || '').trim()) {
    return res.status(400).json({ message: 'IP address is required for SSH or Telnet devices' });
  }
  if (payload.protocol !== 'serial' && !isValidIpv4(payload.ipAddress)) {
    return res.status(400).json({ message: 'Enter a valid IPv4 address' });
  }
  if (payload.protocol === 'serial' && !String(payload.serialPath || '').trim()) {
    return res.status(400).json({ message: 'Serial path is required for serial devices' });
  }
  if (payload.snmpEnabled && !String(payload.ipAddress || '').trim()) {
    return res.status(400).json({ message: 'SNMP requires an IP address' });
  }
  const result = await query(
    `INSERT INTO devices (
      name, hostname, ip_address, device_type, vendor, model, site, protocol, port,
      connection_source, serial_path, baud_rate, snmp_enabled, snmp_community, snmp_port, snmp_version,
      username, password_cipher, enable_password_cipher,
      backup_command, restore_mode_command, save_command, notes, created_by, instance_key
    ) VALUES (
      :name, :hostname, :ipAddress, :deviceType, :vendor, :model, :site, :protocol, :port,
      :connectionSource, :serialPath, :baudRate, :snmpEnabled, :snmpCommunity, :snmpPort, :snmpVersion,
      :username, :passwordCipher, :enablePasswordCipher,
      :backupCommand, :restoreModeCommand, :saveCommand, :notes, :createdBy, :instanceKey
    )`,
    withInstanceScope({ ...payload, createdBy: req.user.id })
  );
  await audit({ deviceId: result.insertId, userId: req.user.id, action: 'device.create', status: 'success' });
  res.status(201).json({ id: result.insertId });
});

router.put('/:id', async (req, res) => {
  const existing = await query('SELECT * FROM devices WHERE id = :id AND instance_key = :instanceKey', withInstanceScope({ id: req.params.id }));
  if (!existing.length) return res.status(404).json({ message: 'Device not found' });
  const payload = normalizeDevicePayload(req.body, existing[0]);
  if (!String(payload.name || '').trim()) {
    return res.status(400).json({ message: 'Device name is required' });
  }
  if (payload.protocol !== 'serial' && !String(payload.ipAddress || '').trim()) {
    return res.status(400).json({ message: 'IP address is required for SSH or Telnet devices' });
  }
  if (payload.protocol !== 'serial' && !isValidIpv4(payload.ipAddress)) {
    return res.status(400).json({ message: 'Enter a valid IPv4 address' });
  }
  if (payload.protocol === 'serial' && !String(payload.serialPath || '').trim()) {
    return res.status(400).json({ message: 'Serial path is required for serial devices' });
  }
  if (payload.snmpEnabled && !String(payload.ipAddress || '').trim()) {
    return res.status(400).json({ message: 'SNMP requires an IP address' });
  }
  await query(
    `UPDATE devices SET
      name = :name, hostname = :hostname, ip_address = :ipAddress, device_type = :deviceType,
      vendor = :vendor, model = :model, site = :site, protocol = :protocol, port = :port,
      connection_source = :connectionSource, serial_path = :serialPath, baud_rate = :baudRate,
      snmp_enabled = :snmpEnabled, snmp_community = :snmpCommunity, snmp_port = :snmpPort, snmp_version = :snmpVersion,
      username = :username,
      password_cipher = :passwordCipher, enable_password_cipher = :enablePasswordCipher,
      backup_command = :backupCommand, restore_mode_command = :restoreModeCommand,
      save_command = :saveCommand, notes = :notes
    WHERE id = :id AND instance_key = :instanceKey`,
    withInstanceScope({ ...payload, id: req.params.id })
  );
  await audit({ deviceId: req.params.id, userId: req.user.id, action: 'device.update', status: 'success' });
  res.json({ message: 'Device updated' });
});

router.delete('/:id', async (req, res) => {
  await query('DELETE FROM devices WHERE id = :id AND instance_key = :instanceKey', withInstanceScope({ id: req.params.id }));
  await audit({ deviceId: null, userId: req.user.id, action: 'device.delete', status: 'success', message: `Deleted device ${req.params.id}` });
  res.json({ message: 'Device deleted' });
});

router.get('/:id/snmp-overview', async (req, res) => {
  const rows = await query('SELECT * FROM devices WHERE id = :id AND instance_key = :instanceKey', withInstanceScope({ id: req.params.id }));
  if (!rows.length) return res.status(404).json({ message: 'Device not found' });
  try {
    const overview = await getSnmpOverview(rows[0]);
    res.json(overview);
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
});

function normalizeDevicePayload(body, existing = {}) {
  return {
    name: body.name ?? existing.name,
    hostname: body.hostname ?? existing.hostname ?? null,
    ipAddress: body.ipAddress ?? body.ip_address ?? existing.ip_address ?? null,
    deviceType: body.deviceType ?? body.device_type ?? existing.device_type ?? 'switch',
    vendor: body.vendor ?? existing.vendor ?? null,
    model: body.model ?? existing.model ?? null,
    site: body.site ?? existing.site ?? null,
    protocol: body.protocol ?? existing.protocol ?? 'ssh',
    connectionSource: normalizeConnectionSource(body.connectionSource ?? body.connection_source ?? existing.connection_source ?? 'local_agent'),
    port: body.port === '' ? null : Number(body.port ?? existing.port ?? (body.protocol === 'telnet' ? 23 : body.protocol === 'ssh' ? 22 : null)),
    serialPath: body.serialPath ?? body.serial_path ?? existing.serial_path ?? null,
    baudRate: Number(body.baudRate ?? body.baud_rate ?? existing.baud_rate ?? 9600),
    snmpEnabled: normalizeBoolean(body.snmpEnabled ?? body.snmp_enabled ?? existing.snmp_enabled ?? false),
    snmpCommunity: body.snmpCommunity ?? body.snmp_community ?? existing.snmp_community ?? 'public',
    snmpPort: Number(body.snmpPort ?? body.snmp_port ?? existing.snmp_port ?? 161) || 161,
    snmpVersion: body.snmpVersion ?? body.snmp_version ?? existing.snmp_version ?? '2c',
    username: body.username ?? existing.username ?? null,
    passwordCipher: body.password ? encryptSecret(body.password) : existing.password_cipher ?? null,
    enablePasswordCipher: body.enablePassword ? encryptSecret(body.enablePassword) : existing.enable_password_cipher ?? null,
    backupCommand: body.backupCommand ?? body.backup_command ?? existing.backup_command ?? 'show running-config',
    restoreModeCommand: body.restoreModeCommand ?? body.restore_mode_command ?? existing.restore_mode_command ?? 'configure terminal',
    saveCommand: body.saveCommand ?? body.save_command ?? existing.save_command ?? 'write memory',
    notes: body.notes ?? existing.notes ?? null
  };
}

export default router;
