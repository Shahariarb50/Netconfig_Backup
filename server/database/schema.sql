CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(190) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('admin','operator') NOT NULL DEFAULT 'operator',
  phone VARCHAR(60) NULL,
  notes TEXT NULL,
  created_by INT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS devices (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(140) NOT NULL,
  hostname VARCHAR(190) NULL,
  ip_address VARCHAR(64) NULL,
  device_type ENUM('switch','router','firewall','other') NOT NULL DEFAULT 'switch',
  vendor VARCHAR(80) NULL,
  model VARCHAR(120) NULL,
  site VARCHAR(140) NULL,
  connection_source ENUM('server','local_agent') NOT NULL DEFAULT 'server',
  protocol ENUM('ssh','telnet','serial') NOT NULL DEFAULT 'ssh',
  port INT NULL,
  serial_path VARCHAR(190) NULL,
  baud_rate INT NOT NULL DEFAULT 9600,
  username VARCHAR(140) NULL,
  password_cipher TEXT NULL,
  enable_password_cipher TEXT NULL,
  backup_command VARCHAR(255) NOT NULL DEFAULT 'show running-config',
  restore_mode_command VARCHAR(255) NOT NULL DEFAULT 'configure terminal',
  save_command VARCHAR(255) NOT NULL DEFAULT 'write memory',
  notes TEXT NULL,
  created_by INT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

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

CREATE TABLE IF NOT EXISTS config_backups (
  id INT AUTO_INCREMENT PRIMARY KEY,
  device_id INT NOT NULL,
  content LONGTEXT NOT NULL,
  content_hash CHAR(64) NOT NULL,
  source ENUM('device','manual','github','restore') NOT NULL DEFAULT 'device',
  github_path VARCHAR(255) NULL,
  github_commit VARCHAR(80) NULL,
  notes TEXT NULL,
  created_by INT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_device_created (device_id, created_at),
  INDEX idx_hash (content_hash)
);

CREATE TABLE IF NOT EXISTS device_actions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  device_id INT NULL,
  user_id INT NULL,
  action VARCHAR(80) NOT NULL,
  status ENUM('success','failed') NOT NULL,
  message TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE SET NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);
