import { query } from '../db.js';

export async function audit({ deviceId = null, userId = null, action, status, message = null }) {
  await query(
    'INSERT INTO device_actions (device_id, user_id, action, status, message) VALUES (:deviceId, :userId, :action, :status, :message)',
    { deviceId, userId, action, status, message }
  );
}
