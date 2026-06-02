const API_BASE = import.meta.env.VITE_API_BASE || '/api';

export function getToken() {
  return localStorage.getItem('netconfig_token');
}

export function setSession(session) {
  localStorage.setItem('netconfig_token', session.token);
  localStorage.setItem('netconfig_user', JSON.stringify(session.user));
}

export function clearSession() {
  localStorage.removeItem('netconfig_token');
  localStorage.removeItem('netconfig_user');
}

function notifySessionExpired(message) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('netconfig:session-expired', {
      detail: { message }
    }));
  }
}

export function currentUser() {
  const raw = localStorage.getItem('netconfig_user');
  return raw ? JSON.parse(raw) : null;
}

export async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}),
        ...(options.headers || {})
      }
    });
  } catch (error) {
    throw new Error('Backend server is not reachable');
  }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) {
    clearSession();
    notifySessionExpired(data.message || 'Session expired. Please log in again.');
    throw new Error(data.message || 'Session expired. Please log in again.');
  }
  if (!response.ok) throw new Error(data.message || 'Request failed');
  return data;
}

export async function downloadApiFile(path, filenameFallback = 'download.txt') {
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      headers: {
        ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {})
      }
    });
  } catch {
    throw new Error('Backend server is not reachable');
  }

  if (response.status === 401) {
    clearSession();
    notifySessionExpired('Session expired. Please log in again.');
    throw new Error('Session expired. Please log in again.');
  }

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.message || 'Download failed');
  }

  const blob = await response.blob();
  const disposition = response.headers.get('content-disposition') || '';
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] || filenameFallback;
  const url = window.URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.URL.revokeObjectURL(url);
  return filename;
}
