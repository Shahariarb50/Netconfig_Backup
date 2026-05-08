import { query } from '../db.js';
import { decryptSecret } from './crypto.js';
import { attachTemplateToDevice } from './vendorTemplates.js';

const pendingJobs = [];
const jobResults = new Map();
let jobId = 1;

export function assertAgent(req, res, next) {
  const expected = process.env.AGENT_TOKEN || 'admin123';
  const received = req.headers['x-agent-token'];
  if (!received || received !== expected) {
    return res.status(401).json({ message: 'Invalid agent token' });
  }
  next();
}

export async function enqueueAgentJob(deviceId, type, payload = {}, timeoutMs = 30000) {
  const devices = await query('SELECT * FROM devices WHERE id = :id', { id: deviceId });
  if (!devices.length) throw new Error('Device not found');
  const device = await attachTemplateToDevice(devices[0]);
  const id = `${Date.now()}-${jobId++}`;
  pendingJobs.push({
    id,
    type,
    device: prepareDevice(device),
    payload,
    createdAt: Date.now()
  });
  return waitForJob(id, timeoutMs);
}

export function nextAgentJob() {
  return pendingJobs.shift() || null;
}

export function completeAgentJob(id, result) {
  jobResults.set(id, result);
  setTimeout(() => jobResults.delete(id), 60000);
}

function waitForJob(id, timeoutMs) {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      if (jobResults.has(id)) {
        clearInterval(timer);
        const result = jobResults.get(id);
        jobResults.delete(id);
        if (result.ok) resolve(result.data);
        else reject(new Error(result.message || 'Local agent job failed'));
        return;
      }
      if (Date.now() - startedAt > timeoutMs) {
        clearInterval(timer);
        reject(new Error('Local agent did not respond. Run the local agent inside your LAN.'));
      }
    }, 300);
  });
}

function prepareDevice(device) {
  return {
    ...device,
    password: decryptSecret(device.password_cipher),
    enablePassword: decryptSecret(device.enable_password_cipher)
  };
}
