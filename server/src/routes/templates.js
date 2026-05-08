import express from 'express';
import { query } from '../db.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { audit } from '../services/audit.js';
import { normalizeDeviceType, normalizeVendor } from '../services/vendorTemplates.js';

const router = express.Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  const rows = await query(
    `SELECT id, name, vendor, device_type, paging_commands, backup_commands,
      restore_mode_command, save_command, notes, created_at, updated_at
     FROM vendor_templates
     ORDER BY vendor ASC, CASE WHEN device_type = 'any' THEN 1 ELSE 0 END, device_type ASC`
  );
  res.json(rows);
});

router.post('/', requireAdmin, async (req, res) => {
  const payload = normalizeTemplatePayload(req.body);
  if (payload.error) return res.status(400).json({ message: payload.error });
  const result = await query(
    `INSERT INTO vendor_templates
      (name, vendor, device_type, paging_commands, backup_commands, restore_mode_command, save_command, notes, created_by)
     VALUES
      (:name, :vendor, :deviceType, :pagingCommands, :backupCommands, :restoreModeCommand, :saveCommand, :notes, :createdBy)`,
    { ...payload, createdBy: req.user.id }
  );
  await audit({ userId: req.user.id, action: 'template.create', status: 'success', message: `${payload.vendor} ${payload.deviceType}` });
  res.status(201).json({ id: result.insertId });
});

router.put('/:id', requireAdmin, async (req, res) => {
  const existing = await query('SELECT * FROM vendor_templates WHERE id = :id', { id: req.params.id });
  if (!existing.length) return res.status(404).json({ message: 'Template not found' });
  const payload = normalizeTemplatePayload(req.body, existing[0]);
  if (payload.error) return res.status(400).json({ message: payload.error });
  await query(
    `UPDATE vendor_templates SET
      name = :name, vendor = :vendor, device_type = :deviceType,
      paging_commands = :pagingCommands, backup_commands = :backupCommands,
      restore_mode_command = :restoreModeCommand, save_command = :saveCommand, notes = :notes
     WHERE id = :id`,
    { ...payload, id: req.params.id }
  );
  await audit({ userId: req.user.id, action: 'template.update', status: 'success', message: `${payload.vendor} ${payload.deviceType}` });
  res.json({ message: 'Template updated' });
});

router.delete('/:id', requireAdmin, async (req, res) => {
  const existing = await query('SELECT * FROM vendor_templates WHERE id = :id', { id: req.params.id });
  if (!existing.length) return res.status(404).json({ message: 'Template not found' });
  await query('DELETE FROM vendor_templates WHERE id = :id', { id: req.params.id });
  await audit({ userId: req.user.id, action: 'template.delete', status: 'success', message: `${existing[0].vendor} ${existing[0].device_type}` });
  res.json({ message: 'Template deleted' });
});

function normalizeTemplatePayload(body, existing = {}) {
  const vendor = normalizeVendor(body.vendor ?? existing.vendor);
  const deviceType = normalizeDeviceType(body.deviceType ?? body.device_type ?? existing.device_type);
  const name = String(body.name ?? existing.name ?? `${vendor} ${deviceType}`).trim();
  const backupCommands = String(body.backupCommands ?? body.backup_commands ?? existing.backup_commands ?? '').trim();
  if (!vendor) return { error: 'Vendor is required' };
  if (!backupCommands) return { error: 'At least one backup command is required' };
  return {
    name,
    vendor,
    deviceType,
    pagingCommands: body.pagingCommands ?? body.paging_commands ?? existing.paging_commands ?? null,
    backupCommands,
    restoreModeCommand: body.restoreModeCommand ?? body.restore_mode_command ?? existing.restore_mode_command ?? null,
    saveCommand: body.saveCommand ?? body.save_command ?? existing.save_command ?? null,
    notes: body.notes ?? existing.notes ?? null
  };
}

export default router;
