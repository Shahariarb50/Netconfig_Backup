CREATE TABLE IF NOT EXISTS vendor_templates (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(140) NOT NULL,
  vendor VARCHAR(80) NOT NULL,
  device_type VARCHAR(40) NOT NULL DEFAULT 'any',
  paging_commands TEXT NULL,
  backup_commands TEXT NOT NULL,
  restore_mode_command VARCHAR(255) NULL,
  save_command VARCHAR(255) NULL,
  notes TEXT NULL,
  created_by INT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uniq_vendor_type (vendor, device_type),
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

INSERT IGNORE INTO vendor_templates
  (name, vendor, device_type, paging_commands, backup_commands, restore_mode_command, save_command, notes)
VALUES
  ('BDCOM Switch', 'BDCOM', 'switch', 'terminal length 0', 'show running-config\nshow startup-config\nshow configuration', 'configure terminal', 'write memory', 'BDCOM devices usually use Cisco-like CLI. Add model-specific commands here if needed.'),
  ('Cisco IOS', 'Cisco', 'any', 'terminal length 0', 'show running-config\nshow startup-config', 'configure terminal', 'write memory', 'Cisco IOS style backup profile.'),
  ('Huawei VRP', 'Huawei', 'any', 'screen-length 0 temporary', 'display current-configuration', 'system-view', 'save', 'Huawei VRP style backup profile.'),
  ('Juniper Junos', 'Juniper', 'any', 'set cli screen-length 0', 'show configuration', 'configure', 'commit', 'Juniper Junos style backup profile.'),
  ('MikroTik RouterOS', 'MikroTik', 'any', '/terminal pager disabled', '/export', '', '', 'MikroTik RouterOS export profile.'),
  ('H3C Comware', 'H3C', 'any', 'screen-length disable', 'display current-configuration', 'system-view', 'save force', 'H3C/Comware style backup profile.');
