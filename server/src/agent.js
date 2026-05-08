import dotenv from 'dotenv';
import { backupDeviceConfig, restoreDeviceConfig, runDeviceCommand, testDeviceConnection } from './services/deviceConnection.js';

dotenv.config();

const serverUrl = (process.env.AGENT_SERVER_URL || 'http://13.127.248.106/api').replace(/\/$/, '');
const token = process.env.AGENT_TOKEN || 'admin123';

async function api(path, options = {}) {
  const response = await fetch(`${serverUrl}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'x-agent-token': token,
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || `HTTP ${response.status}`);
  return data;
}

async function handleJob(job) {
  if (job.type === 'status') {
    await testDeviceConnection(job.device);
    return { connected: true };
  }
  if (job.type === 'command') {
    return await runDeviceCommand(job.device, job.payload.command);
  }
  if (job.type === 'backup') {
    return await backupDeviceConfig(job.device);
  }
  if (job.type === 'restore') {
    return await restoreDeviceConfig(job.device, job.payload.content);
  }
  throw new Error(`Unknown job type: ${job.type}`);
}

async function poll() {
  try {
    const { job } = await api('/agent/job');
    if (!job) return;
    try {
      const data = await handleJob(job);
      await api(`/agent/job/${job.id}/result`, {
        method: 'POST',
        body: JSON.stringify({ ok: true, data })
      });
      console.log(`[agent] ${job.type} done for ${job.device.name}`);
    } catch (error) {
      await api(`/agent/job/${job.id}/result`, {
        method: 'POST',
        body: JSON.stringify({ ok: false, message: error.message })
      });
      console.error(`[agent] ${job.type} failed: ${error.message}`);
    }
  } catch (error) {
    console.error(`[agent] poll failed: ${error.message}`);
  }
}

console.log(`[agent] connected to ${serverUrl}`);
setInterval(poll, Number(process.env.AGENT_POLL_MS || 2000));
poll();
