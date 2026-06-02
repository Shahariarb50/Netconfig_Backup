import express from 'express';
import { query } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { backupDeviceConfig } from '../services/deviceConnection.js';
import { sha256 } from '../services/crypto.js';
import { audit } from '../services/audit.js';
import { withInstanceScope } from '../services/instance.js';
import { attachTemplateToDevice } from '../services/vendorTemplates.js';

const router = express.Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  const rows = await query(
    `SELECT b.id, b.device_id,
      ROW_NUMBER() OVER (PARTITION BY b.device_id ORDER BY b.id ASC) AS backup_no,
      COALESCE(d.name, b.snapshot_device_name, 'Deleted device') AS device_name,
      COALESCE(d.ip_address, b.snapshot_ip_address) AS ip_address,
      COALESCE(d.vendor, b.snapshot_vendor) AS vendor,
      COALESCE(d.protocol, b.snapshot_protocol) AS protocol,
      b.content_hash, b.source, b.notes, b.created_at, u.name AS created_by_name
     FROM config_backups b
     LEFT JOIN devices d ON d.id = b.device_id AND d.instance_key = b.instance_key
     LEFT JOIN users u ON u.id = b.created_by
     WHERE b.instance_key = :instanceKey
     ORDER BY b.created_at DESC
     LIMIT 200`,
    withInstanceScope()
  );
  res.json(rows);
});

router.get('/device/:deviceId', async (req, res) => {
  const rows = await query(
    `SELECT id, device_id,
      ROW_NUMBER() OVER (PARTITION BY device_id ORDER BY id ASC) AS backup_no,
      content_hash, source, notes, created_at
     FROM config_backups
     WHERE device_id = :deviceId AND instance_key = :instanceKey
     ORDER BY id DESC`,
    withInstanceScope({ deviceId: req.params.deviceId })
  );
  res.json(rows);
});

router.get('/:id', async (req, res) => {
  const rows = await query(
    `SELECT b.*,
      (SELECT COUNT(*) FROM config_backups bx WHERE bx.device_id = b.device_id AND bx.id <= b.id AND bx.instance_key = b.instance_key) AS backup_no
     FROM config_backups b
     WHERE b.id = :id AND b.instance_key = :instanceKey`,
    withInstanceScope({ id: req.params.id })
  );
  if (!rows.length) return res.status(404).json({ message: 'Backup not found' });
  res.json(rows[0]);
});

router.get('/:id/download', async (req, res) => {
  const rows = await query(
    `SELECT b.*,
      (SELECT COUNT(*) FROM config_backups bx WHERE bx.device_id = b.device_id AND bx.id <= b.id AND bx.instance_key = b.instance_key) AS backup_no
     FROM config_backups b
     WHERE b.id = :id AND b.instance_key = :instanceKey`,
    withInstanceScope({ id: req.params.id })
  );
  if (!rows.length) return res.status(404).json({ message: 'Backup not found' });

  const backup = rows[0];
  const safeName = String(backup.snapshot_device_name || `device-${backup.device_id || backup.id}`)
    .replace(/[^a-z0-9._-]+/gi, '_')
    .replace(/^_+|_+$/g, '') || `device-${backup.device_id || backup.id}`;
  const timestamp = new Date(backup.created_at || Date.now()).toISOString().replace(/[:.]/g, '-');
  const filename = `${safeName}_backup_${backup.backup_no || backup.id}_${timestamp}.txt`;

  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(String(backup.content || ''));
});

router.delete('/:id', async (req, res) => {
  const rows = await query('SELECT * FROM config_backups WHERE id = :id AND instance_key = :instanceKey', withInstanceScope({ id: req.params.id }));
  if (!rows.length) return res.status(404).json({ message: 'Backup not found' });
  await query('DELETE FROM config_backups WHERE id = :id AND instance_key = :instanceKey', withInstanceScope({ id: req.params.id }));
  await audit({ deviceId: rows[0].device_id, userId: req.user.id, action: 'backup.delete', status: 'success', message: `Deleted backup ${req.params.id}` });
  res.json({ message: 'Backup deleted' });
});

router.post('/device/:deviceId/pull', async (req, res) => {
  return handlePullRequest(req, res);
});

async function handlePullRequest(req, res) {
  const devices = await query('SELECT * FROM devices WHERE id = :id AND instance_key = :instanceKey', withInstanceScope({ id: req.params.deviceId }));
  if (!devices.length) return res.status(404).json({ message: 'Device not found' });
  const device = await attachTemplateToDevice(devices[0]);
  try {
    const content = await backupDeviceConfig(device);
    validatePulledConfig(content);
    const backup = await createBackup({
      device,
      content,
      source: 'device',
      notes: req.body.notes,
      userId: req.user.id
    });
    await audit({ deviceId: device.id, userId: req.user.id, action: 'backup.pull', status: 'success', message: device.backupProfile ? `Template: ${device.backupProfile.name}` : null });
    res.status(201).json(backup);
  } catch (error) {
    const message = error?.message || 'Backup pull failed';
    await audit({ deviceId: device.id, userId: req.user.id, action: 'backup.pull', status: 'failed', message });
    res.status(500).json({ message });
  }
}

router.post('/device/:deviceId/manual', async (req, res) => {
  const devices = await query('SELECT * FROM devices WHERE id = :id AND instance_key = :instanceKey', withInstanceScope({ id: req.params.deviceId }));
  if (!devices.length) return res.status(404).json({ message: 'Device not found' });
  try {
    const backup = await createBackup({
      device: devices[0],
      content: req.body.content || '',
      source: 'manual',
      notes: req.body.notes,
      userId: req.user.id
    });
    await audit({ deviceId: devices[0].id, userId: req.user.id, action: 'backup.manual', status: 'success' });
    res.status(201).json(backup);
  } catch (error) {
    const message = error?.message || 'Manual backup save failed';
    await audit({ deviceId: devices[0].id, userId: req.user.id, action: 'backup.manual', status: 'failed', message });
    res.status(500).json({ message });
  }
});

async function createBackup({ device, content, source, notes, userId }) {
  const contentHash = sha256(content);
  const result = await query(
    `INSERT INTO config_backups (
      device_id, snapshot_device_name, snapshot_ip_address, snapshot_vendor, snapshot_protocol,
      content, content_hash, source, notes, created_by, instance_key
     ) VALUES (
      :deviceId, :snapshotDeviceName, :snapshotIpAddress, :snapshotVendor, :snapshotProtocol,
      :content, :contentHash, :source, :notes, :userId, :instanceKey
    )`,
    withInstanceScope({
      deviceId: device.id,
      snapshotDeviceName: device.name || null,
      snapshotIpAddress: device.ip_address || null,
      snapshotVendor: device.vendor || null,
      snapshotProtocol: device.protocol || null,
      content,
      contentHash,
      source,
      notes: notes || null,
      userId
    })
  );
  return {
    id: result.insertId,
    deviceId: device.id,
    contentHash,
    changed: true
  };
}

function validatePulledConfig(content) {
  const text = String(content || '').trim();
  if (!text) {
    throw new Error('Device returned empty backup content');
  }
  const head = text
    .split('\n')
    .slice(0, 6)
    .join('\n')
    .trim();
  const tail = text
    .split('\n')
    .slice(-6)
    .join('\n')
    .trim();
  const authOnlyPattern = /^(user access verification\s*)?(username|login|password)\s*:?\s*$/i;
  if (
    /(authentication failed|access denied|login invalid|login incorrect|bad passwords?|invalid password)/i.test(text) ||
    authOnlyPattern.test(head) ||
    authOnlyPattern.test(tail)
  ) {
    throw new Error('Device is still asking for login credentials. Verify saved username and password before pulling backup.');
  }
  if (!/(building configuration|current configuration|hostname|interface|vlan|router|ip address|system-view|set system|\/interface|^version\s)/im.test(text)) {
    throw new Error('Device response does not look like a configuration backup. Check login credentials and backup template commands.');
  }
}

export default router;
