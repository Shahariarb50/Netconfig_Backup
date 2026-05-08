import { query } from '../db.js';

const defaultRestoreCommand = 'configure terminal';
const defaultSaveCommand = 'write memory';

export function normalizeVendor(value) {
  return String(value || '').trim();
}

export function normalizeDeviceType(value) {
  return String(value || 'any').trim().toLowerCase() || 'any';
}

export function splitCommandLines(value) {
  return String(value || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export async function findTemplateForDevice(device) {
  const vendor = normalizeVendor(device.vendor);
  if (!vendor) return null;
  const rows = await query(
    `SELECT *
     FROM vendor_templates
     WHERE LOWER(vendor) = LOWER(:vendor)
       AND (device_type = :deviceType OR device_type = 'any')
     ORDER BY CASE WHEN device_type = :deviceType THEN 0 ELSE 1 END, updated_at DESC
     LIMIT 1`,
    { vendor, deviceType: normalizeDeviceType(device.device_type) }
  );
  return rows[0] || null;
}

export async function attachTemplateToDevice(device) {
  const template = await findTemplateForDevice(device);
  if (!template) return device;
  const restoreModeCommand = device.restore_mode_command && device.restore_mode_command !== defaultRestoreCommand
    ? device.restore_mode_command
    : template.restore_mode_command || device.restore_mode_command;
  const saveCommand = device.save_command && device.save_command !== defaultSaveCommand
    ? device.save_command
    : template.save_command || device.save_command;
  return {
    ...device,
    restore_mode_command: restoreModeCommand,
    save_command: saveCommand,
    backupProfile: {
      id: template.id,
      name: template.name,
      vendor: template.vendor,
      device_type: template.device_type,
      paging_commands: template.paging_commands,
      backup_commands: template.backup_commands,
      restore_mode_command: template.restore_mode_command,
      save_command: template.save_command
    }
  };
}
