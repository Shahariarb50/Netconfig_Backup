import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import rateLimit from 'express-rate-limit';
import authRoutes from './routes/auth.js';
import deviceRoutes from './routes/devices.js';
import backupRoutes from './routes/backups.js';
import auditRoutes from './routes/audit.js';
import templateRoutes from './routes/templates.js';
import { isUsingFallback, query } from './db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

process.on('unhandledRejection', (error) => {
  console.error('Unhandled promise rejection:', error);
});

process.on('uncaughtException', (error) => {
  console.error('Uncaught exception:', error);
});

const app = express();
const port = Number(process.env.PORT || 4000);

app.use(cors({ origin: process.env.CLIENT_ORIGIN || 'http://localhost:5173' }));
app.use(express.json({ limit: '10mb' }));
app.use(rateLimit({ windowMs: 60_000, max: 240 }));

app.get('/api/health', async (req, res) => {
  await query('SELECT 1');
  res.json({ ok: true, database: isUsingFallback() ? 'json-fallback' : 'connected' });
});

app.get('/', (req, res) => {
  res.send('NetConfig Backup Backend is running');
});

app.use('/api/auth', authRoutes);
app.use('/api/devices', deviceRoutes);
app.use('/api/backups', backupRoutes);
app.use('/api/audit', auditRoutes);
app.use('/api/templates', templateRoutes);

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ message: 'Server error' });
});

app.listen(port, () => {
  console.log(`NetConfig Backup API running on http://localhost:${port}`);
});
