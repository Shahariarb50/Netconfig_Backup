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

export function currentUser() {
  const raw = localStorage.getItem('netconfig_user');
  return raw ? JSON.parse(raw) : null;
}

export async function api(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}),
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || 'Request failed');
  return data;
}
