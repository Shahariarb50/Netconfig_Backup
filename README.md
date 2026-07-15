# Network Configuration Backup

React + Express + MySQL application for keeping switch/router configuration backups and restoring configurations to replacement devices through SSH, Telnet, or serial console.

## Features

- Admin-only user creation
- Login with JWT authentication
- Profile and password update
- Device inventory for switches and routers
- SSH, Telnet, and serial connection profiles
- Serial port auto-detection endpoint
- Pull running configuration from devices and save versioned backups
- Compare/latest-change status through content hashes
- Restore a saved configuration to a replacement device
- Command terminal endpoint for controlled configuration commands

## Setup

1. Create a MySQL database:

```sql
CREATE DATABASE netconfig_backup CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

2. Import schema:

```bash
mysql -u root -p netconfig_backup < server/database/schema.sql
```

3. Copy environment file:

```bash
copy server\.env.example server\.env
```

4. Edit `server/.env` with MySQL and JWT settings.
   If you deploy the app on multiple machines and want each host to keep its own device/audit data, set a unique `INSTANCE_KEY` per host. If blank, the server uses the machine hostname automatically.

5. Install dependencies and run:

```bash
npm run install:all
npm run dev
```

Client: `http://localhost:5173`

API: `http://localhost:4000`

Docker frontend: `http://localhost:8081`

## First Admin

When no users exist, call:

```http
POST /api/auth/bootstrap-admin
```

After the first admin exists, only admins can create users from the app.

## Device Notes

Different vendors use different commands. The app stores command templates per device:

- Backup command: default `show running-config`
- Restore mode command: default `configure terminal`
- Save command: default `write memory`

For MikroTik, Juniper, Huawei, or other devices, adjust those commands in the device form before backup/restore.
