import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { query } from '../db.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';

const router = express.Router();

function tokenFor(user) {
  return jwt.sign({ id: user.id, role: user.role }, process.env.JWT_SECRET || 'dev-secret', {
    expiresIn: '12h'
  });
}

router.post('/bootstrap-admin', async (req, res) => {
  const existing = await query('SELECT COUNT(*) AS total FROM users');
  if (existing[0].total > 0) {
    return res.status(409).json({ message: 'Admin already bootstrapped' });
  }
  const { name, email, password, phone, notes } = req.body;
  if (!name || !email || !password) {
    return res.status(400).json({ message: 'Name, email, and password are required' });
  }
  const passwordHash = await bcrypt.hash(password, 12);
  const result = await query(
    'INSERT INTO users (name, email, password_hash, role, phone, notes) VALUES (:name, :email, :passwordHash, "admin", :phone, :notes)',
    { name, email, passwordHash, phone: phone || null, notes: notes || null }
  );
  res.status(201).json({ id: result.insertId, message: 'Admin created' });
});

router.get('/bootstrap-status', async (req, res) => {
  const existing = await query('SELECT COUNT(*) AS total FROM users');
  res.json({ needsBootstrap: existing[0].total === 0 });
});

router.post('/login', async (req, res) => {
  const { email, password } = req.body;
  const users = await query('SELECT * FROM users WHERE email = :email', { email });
  const user = users[0];
  if (!user || !(await bcrypt.compare(password || '', user.password_hash))) {
    return res.status(401).json({ message: 'Invalid email or password' });
  }
  res.json({
    token: tokenFor(user),
    user: { id: user.id, name: user.name, email: user.email, role: user.role, phone: user.phone, notes: user.notes }
  });
});

router.get('/me', requireAuth, (req, res) => {
  res.json(req.user);
});

router.post('/users', requireAuth, requireAdmin, async (req, res) => {
  const { name, email, password, role = 'operator', phone, notes } = req.body;
  if (!name || !email || !password) {
    return res.status(400).json({ message: 'Name, email, and password are required' });
  }
  const passwordHash = await bcrypt.hash(password, 12);
  const result = await query(
    'INSERT INTO users (name, email, password_hash, role, phone, notes, created_by) VALUES (:name, :email, :passwordHash, :role, :phone, :notes, :createdBy)',
    { name, email, passwordHash, role, phone: phone || null, notes: notes || null, createdBy: req.user.id }
  );
  res.status(201).json({ id: result.insertId });
});

router.get('/users', requireAuth, requireAdmin, async (req, res) => {
  const users = await query('SELECT id, name, email, role, phone, notes, created_at FROM users ORDER BY created_at DESC');
  res.json(users);
});

router.delete('/users/:id', requireAuth, requireAdmin, async (req, res) => {
  const targetId = Number(req.params.id);
  if (targetId === req.user.id) {
    return res.status(400).json({ message: 'You cannot delete your own account' });
  }
  const users = await query('SELECT * FROM users WHERE id = :id', { id: targetId });
  if (!users.length) {
    return res.status(404).json({ message: 'User not found' });
  }
  await query('DELETE FROM users WHERE id = :id', { id: targetId });
  res.json({ message: 'User deleted' });
});

router.put('/me', requireAuth, async (req, res) => {
  const { name, email, phone, notes } = req.body;
  const normalizedEmail = String(email || req.user.email || '').trim().toLowerCase();
  if (!normalizedEmail) {
    return res.status(400).json({ message: 'Email is required' });
  }
  const existing = await query('SELECT * FROM users WHERE email = :email', { email: normalizedEmail });
  const duplicate = existing.find((user) => user.id !== req.user.id);
  if (duplicate) {
    return res.status(409).json({ message: 'Email is already in use' });
  }
  await query('UPDATE users SET name = :name, email = :email, phone = :phone, notes = :notes WHERE id = :id', {
    id: req.user.id,
    name: name || req.user.name,
    email: normalizedEmail,
    phone: phone || null,
    notes: notes || null
  });
  res.json({ message: 'Profile updated' });
});

router.put('/me/password', requireAuth, async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  const users = await query('SELECT * FROM users WHERE id = :id', { id: req.user.id });
  if (!(await bcrypt.compare(currentPassword || '', users[0].password_hash))) {
    return res.status(400).json({ message: 'Current password is incorrect' });
  }
  const passwordHash = await bcrypt.hash(newPassword, 12);
  await query('UPDATE users SET password_hash = :passwordHash WHERE id = :id', {
    id: req.user.id,
    passwordHash
  });
  res.json({ message: 'Password changed' });
});

export default router;
