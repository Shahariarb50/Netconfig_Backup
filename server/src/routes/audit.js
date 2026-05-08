import express from 'express';
import { query } from '../db.js';
import { requireAuth } from '../middleware/auth.js';

const router = express.Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  const rows = await query(
    `SELECT a.id, a.device_id, d.name AS device_name, a.user_id, u.name AS user_name,
      a.action, a.status, a.message, a.created_at
     FROM device_actions a
     LEFT JOIN devices d ON d.id = a.device_id
     LEFT JOIN users u ON u.id = a.user_id
     ORDER BY a.created_at DESC
     LIMIT 200`
  );
  res.json(rows);
});

export default router;
