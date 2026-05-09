import express from 'express';
import { query } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { backupDeviceConfig, restoreDeviceConfig } from '../services/deviceConnection.js';
import { sha256 } from '../services/crypto.js';
import { audit } from '../services/audit.js';
import { configFilePath, ensureBackupRepo, pushBackupToGit, readBackupFile, saveBackupFile } from '../services/gitSync.js';
import { enqueueAgentJob } from '../services/agentJobs.js';
import { attachTemplateToDevice } from '../services/vendorTemplates.js';

const router = express.Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  const rows = await query(
    `SELECT b.id, b.device_id,
      ROW_NUMBER() OVER (PARTITION BY b.device_id ORDER BY b.id ASC) AS backup_no,
      d.name AS device_name, d.ip_address, b.content_hash, b.source,
      b.github_path, b.github_commit, b.notes, b.created_at, u.name AS created_by_name
     FROM config_backups b
     JOIN devices d ON d.id = b.device_id
     LEFT JOIN users u ON u.id = b.created_by
     ORDER BY b.created_at DESC
     LIMIT 200`
  );
  res.json(rows);
});

router.get('/device/:deviceId', async (req, res) => {
  const rows = await query(
    `SELECT id, device_id,
      ROW_NUMBER() OVER (PARTITION BY device_id ORDER BY id ASC) AS backup_no,
      content_hash, source, github_path, github_commit, notes, created_at
     FROM config_backups WHERE device_id = :deviceId ORDER BY id DESC`,
    { deviceId: req.params.deviceId }
  );
  res.json(rows);
});

router.get('/:id', async (req, res) => {
  const rows = await query(
    `SELECT b.*,
      (SELECT COUNT(*) FROM config_backups bx WHERE bx.device_id = b.device_id AND bx.id <= b.id) AS backup_no
     FROM config_backups b WHERE b.id = :id`,
    { id: req.params.id }
  );
  if (!rows.length) return res.status(404).json({ message: 'Backup not found' });
  res.json(rows[0]);
});

router.delete('/:id', async (req, res) => {
  const rows = await query('SELECT * FROM config_backups WHERE id = :id', { id: req.params.id });
  if (!rows.length) return res.status(404).json({ message: 'Backup not found' });
  await query('DELETE FROM config_backups WHERE id = :id', { id: req.params.id });
  await audit({ deviceId: rows[0].device_id, userId: req.user.id, action: 'backup.delete', status: 'success', message: `Deleted backup ${req.params.id}` });
  res.json({ message: 'Backup deleted' });
});

router.post('/device/:deviceId/pull', async (req, res) => {
  const devices = await query('SELECT * FROM devices WHERE id = :id', { id: req.params.deviceId });
  if (!devices.length) return res.status(404).json({ message: 'Device not found' });
  const device = await attachTemplateToDevice(devices[0]);
  try {
    const content = device.connection_source === 'local_agent'
      ? await enqueueAgentJob(device.id, 'backup', {})
      : await backupDeviceConfig(device);
    const backup = await createBackup({
      device,
      content,
      source: 'device',
      notes: req.body.notes,
      userId: req.user.id,
      pushGit: Boolean(req.body.pushGit)
    });
    await audit({ deviceId: device.id, userId: req.user.id, action: 'backup.pull', status: 'success', message: device.backupProfile ? `Template: ${device.backupProfile.name}` : null });
    res.status(201).json(backup);
  } catch (error) {
    const message = normalizeBackupError(error);
    await audit({ deviceId: device.id, userId: req.user.id, action: 'backup.pull', status: 'failed', message });
    res.status(500).json({ message });
  }
});

router.post('/device/:deviceId/manual', async (req, res) => {
  const devices = await query('SELECT * FROM devices WHERE id = :id', { id: req.params.deviceId });
  if (!devices.length) return res.status(404).json({ message: 'Device not found' });
  try {
    const backup = await createBackup({
      device: devices[0],
      content: req.body.content || '',
      source: 'manual',
      notes: req.body.notes,
      userId: req.user.id,
      pushGit: Boolean(req.body.pushGit)
    });
    await audit({ deviceId: devices[0].id, userId: req.user.id, action: 'backup.manual', status: 'success' });
    res.status(201).json(backup);
  } catch (error) {
    const message = normalizeBackupError(error);
    await audit({ deviceId: devices[0].id, userId: req.user.id, action: 'backup.manual', status: 'failed', message });
    res.status(500).json({ message });
  }
});

router.post('/:id/push-github', async (req, res) => {
  const rows = await query(
    `SELECT b.*, d.name, d.ip_address, d.hostname FROM config_backups b JOIN devices d ON d.id = b.device_id WHERE b.id = :id`,
    { id: req.params.id }
  );
  if (!rows.length) return res.status(404).json({ message: 'Backup not found' });
  const backup = rows[0];
  try {
    const relativePath = backup.github_path || configFilePath(backup, backup.id);
    await ensureBackupRepo();
    await saveBackupFile(relativePath, backup.content);
    const commit = await pushBackupToGit(relativePath, `Backup ${backup.name} #${backup.id}`);
    await query('UPDATE config_backups SET github_path = :path, github_commit = :commit WHERE id = :id', {
      id: backup.id,
      path: relativePath,
      commit
    });
    await audit({ deviceId: backup.device_id, userId: req.user.id, action: 'backup.github', status: 'success', message: commit });
    res.json({ githubPath: relativePath, commit });
  } catch (error) {
    const message = normalizeBackupError(error);
    await audit({ deviceId: backup.device_id, userId: req.user.id, action: 'backup.github', status: 'failed', message });
    res.status(500).json({ message });
  }
});

router.post('/:id/restore/:deviceId', async (req, res) => {
  const backups = await query('SELECT * FROM config_backups WHERE id = :id', { id: req.params.id });
  const devices = await query('SELECT * FROM devices WHERE id = :id', { id: req.params.deviceId });
  if (!backups.length) return res.status(404).json({ message: 'Backup not found' });
  if (!devices.length) return res.status(404).json({ message: 'Target device not found' });
  const device = await attachTemplateToDevice(devices[0]);
  try {
    const content = req.body.source === 'github' && backups[0].github_path
      ? await readBackupFile(backups[0].github_path)
      : backups[0].content;
    const output = device.connection_source === 'local_agent'
      ? await enqueueAgentJob(device.id, 'restore', { content }, 60000)
      : await restoreDeviceConfig(device, content);
    await audit({ deviceId: device.id, userId: req.user.id, action: 'backup.restore', status: 'success' });
    res.json({ output });
  } catch (error) {
    await audit({ deviceId: device.id, userId: req.user.id, action: 'backup.restore', status: 'failed', message: error.message });
    res.status(500).json({ message: error.message });
  }
});

async function createBackup({ device, content, source, notes, userId, pushGit }) {
  const contentHash = sha256(content);
  const result = await query(
    `INSERT INTO config_backups (device_id, content, content_hash, source, notes, created_by)
     VALUES (:deviceId, :content, :contentHash, :source, :notes, :userId)`,
    { deviceId: device.id, content, contentHash, source, notes: notes || null, userId }
  );
  let githubPath = null;
  let githubCommit = null;
  if (pushGit) {
    await ensureBackupRepo();
    githubPath = configFilePath(device, result.insertId);
    await saveBackupFile(githubPath, content);
    githubCommit = await pushBackupToGit(githubPath, `Backup ${device.name} #${result.insertId}`);
    await query('UPDATE config_backups SET github_path = :path, github_commit = :commit WHERE id = :id', {
      id: result.insertId,
      path: githubPath,
      commit: githubCommit
    });
  }
  return {
    id: result.insertId,
    deviceId: device.id,
    contentHash,
    githubPath,
    githubCommit,
    changed: true
  };
}

export default router;

function normalizeBackupError(error) {
  const raw = String(error?.message || error || '').trim();
  if (/repository .* not found/i.test(raw) || /remote: repository not found/i.test(raw)) {
    return 'GitHub repository not found or private access is missing. Verify GIT_REMOTE_URL and GitHub credentials.';
  }
  if (/authentication failed/i.test(raw) || /could not read username/i.test(raw) || /fatal: could not read/i.test(raw)) {
    return 'GitHub authentication failed. Sign in to Git for Windows or use a token-enabled remote URL.';
  }
  if (/spawn git enoent/i.test(raw)) {
    return 'Git is not available to the server process. Install Git for Windows or configure the git binary path.';
  }
  return raw;
}
