import os from 'node:os';

function sanitize(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'default-instance';
}

export function getInstanceKey() {
  return sanitize(process.env.INSTANCE_KEY || process.env.COMPUTERNAME || process.env.HOSTNAME || os.hostname());
}

export function withInstanceScope(params = {}) {
  return { ...params, instanceKey: getInstanceKey() };
}
