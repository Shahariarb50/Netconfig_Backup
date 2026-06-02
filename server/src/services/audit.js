import { query } from '../db.js';
import { withInstanceScope } from './instance.js';

export async function audit({ deviceId = null, userId = null, action, status, message = null }) {
  await query(
    'INSERT INTO device_actions (device_id, user_id, action, status, message, instance_key) VALUES (:deviceId, :userId, :action, :status, :message, :instanceKey)',
    withInstanceScope({ deviceId, userId, action, status, message })
  );
}
