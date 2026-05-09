import express from 'express';
import { query } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { encryptSecret } from '../services/crypto.js';
import { autoSelectSerialPort, listSerialPorts, runDeviceCommand, runDeviceCommandSequence, testDeviceConnection } from '../services/deviceConnection.js';
import { audit } from '../services/audit.js';
import { enqueueAgentJob } from '../services/agentJobs.js';
import { attachTemplateToDevice } from '../services/vendorTemplates.js';

const router = express.Router();

router.use(requireAuth);

const deviceColumns = `
  id, name, hostname, ip_address, device_type, vendor, model, site, protocol, port,
  connection_source, serial_path, baud_rate, username, backup_command, restore_mode_command, save_command,
  notes, created_at, updated_at
`;

const deviceSelectColumns = deviceColumns
  .split(',')
  .map((column) => `d.${column.trim()}`)
  .join(', ');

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
        SELECT device_id, MAX(id) AS id FROM config_backups GROUP BY device_id
      ) latest ON latest.id = cb.id
    ) b ON b.device_id = d.id
    ORDER BY d.name ASC
  `);
  res.json(devices);
});

router.get('/statuses', async (req, res) => {
  const devices = await query('SELECT * FROM devices ORDER BY name ASC');
  const statuses = await Promise.all(devices.map(async (device) => {
    try {
      if (device.connection_source === 'local_agent') {
        await enqueueAgentJob(device.id, 'status', {}, 12000);
      } else {
        await testDeviceConnection(device);
      }
      return {
        id: device.id,
        online: true,
        status: 'online',
        checkedAt: new Date().toISOString(),
        message: `${device.connection_source === 'local_agent' ? 'Local agent' : device.protocol.toUpperCase()} connected`
      };
    } catch (error) {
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
  const rows = await query(`SELECT ${deviceColumns} FROM devices WHERE id = :id`, { id: req.params.id });
  if (!rows.length) return res.status(404).json({ message: 'Device not found' });
  res.json(rows[0]);
});

router.post('/', async (req, res) => {
  const payload = normalizeDevicePayload(req.body);
  const result = await query(
    `INSERT INTO devices (
      name, hostname, ip_address, device_type, vendor, model, site, protocol, port,
      connection_source, serial_path, baud_rate, username, password_cipher, enable_password_cipher,
      backup_command, restore_mode_command, save_command, notes, created_by
    ) VALUES (
      :name, :hostname, :ipAddress, :deviceType, :vendor, :model, :site, :protocol, :port,
      :connectionSource, :serialPath, :baudRate, :username, :passwordCipher, :enablePasswordCipher,
      :backupCommand, :restoreModeCommand, :saveCommand, :notes, :createdBy
    )`,
    { ...payload, createdBy: req.user.id }
  );
  await audit({ deviceId: result.insertId, userId: req.user.id, action: 'device.create', status: 'success' });
  res.status(201).json({ id: result.insertId });
});

router.put('/:id', async (req, res) => {
  const existing = await query('SELECT * FROM devices WHERE id = :id', { id: req.params.id });
  if (!existing.length) return res.status(404).json({ message: 'Device not found' });
  const payload = normalizeDevicePayload(req.body, existing[0]);
  await query(
    `UPDATE devices SET
      name = :name, hostname = :hostname, ip_address = :ipAddress, device_type = :deviceType,
      vendor = :vendor, model = :model, site = :site, protocol = :protocol, port = :port,
      connection_source = :connectionSource, serial_path = :serialPath, baud_rate = :baudRate, username = :username,
      password_cipher = :passwordCipher, enable_password_cipher = :enablePasswordCipher,
      backup_command = :backupCommand, restore_mode_command = :restoreModeCommand,
      save_command = :saveCommand, notes = :notes
    WHERE id = :id`,
    { ...payload, id: req.params.id }
  );
  await audit({ deviceId: req.params.id, userId: req.user.id, action: 'device.update', status: 'success' });
  res.json({ message: 'Device updated' });
});

router.delete('/:id', async (req, res) => {
  await query('DELETE FROM devices WHERE id = :id', { id: req.params.id });
  await audit({ deviceId: null, userId: req.user.id, action: 'device.delete', status: 'success', message: `Deleted device ${req.params.id}` });
  res.json({ message: 'Device deleted' });
});

router.post('/:id/test-command', async (req, res) => {
  const rows = await query('SELECT * FROM devices WHERE id = :id', { id: req.params.id });
  if (!rows.length) return res.status(404).json({ message: 'Device not found' });
  const device = await attachTemplateToDevice(rows[0]);
  try {
    const requestedCommand = String(req.body.command || device.backup_command || '').trim();
    const autoPagedCommands = /show\s+(running-config|startup-config)|display\s+current-configuration|show\s+configuration/i.test(requestedCommand)
      ? ['terminal length 0', requestedCommand]
      : null;
    const output = device.connection_source === 'local_agent'
      ? await enqueueAgentJob(device.id, 'command', { command: requestedCommand })
      : autoPagedCommands
        ? await runDeviceCommandSequence(device, autoPagedCommands)
        : await runDeviceCommand(device, requestedCommand);
    await audit({ deviceId: req.params.id, userId: req.user.id, action: 'device.command', status: 'success' });
    res.json({ output });
  } catch (error) {
    await audit({ deviceId: req.params.id, userId: req.user.id, action: 'device.command', status: 'failed', message: error.message });
    res.status(500).json({ message: error.message });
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
    connectionSource: body.connectionSource ?? body.connection_source ?? existing.connection_source ?? 'server',
    port: body.port === '' ? null : Number(body.port ?? existing.port ?? (body.protocol === 'telnet' ? 23 : body.protocol === 'ssh' ? 22 : null)),
    serialPath: body.serialPath ?? body.serial_path ?? existing.serial_path ?? null,
    baudRate: Number(body.baudRate ?? body.baud_rate ?? existing.baud_rate ?? 9600),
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
