import axios from 'axios';

export type User = { id: string; name: string; email: string; role: 'CUSTOMER' | 'AGENT' | 'ADMIN'; available?: boolean };

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:4000';
const http = axios.create({ baseURL: API_URL, timeout: 15000 });

export function readToken() {
  return localStorage.getItem('qassistly-token');
}

export function saveSession(token: string, user: User) {
  localStorage.setItem('qassistly-token', token);
  localStorage.setItem('qassistly-user', JSON.stringify(user));
  window.dispatchEvent(new Event('qassistly-auth-change'));
}

export function clearSession() {
  localStorage.removeItem('qassistly-token');
  localStorage.removeItem('qassistly-user');
  window.dispatchEvent(new Event('qassistly-auth-change'));
}

export function setCachedUser(user: User) {
  localStorage.setItem('qassistly-user', JSON.stringify(user));
  window.dispatchEvent(new Event('qassistly-auth-change'));
}

type ApiOptions = { method?: string; body?: string; headers?: Record<string, string> };

export async function api<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const token = readToken();
  try {
    const result = await http.request<T>({
      url: path,
      method: options.method ?? 'GET',
      data: options.body ? JSON.parse(options.body) as unknown : undefined,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers
      }
    });
    return result.data;
  } catch (error) {
    if (axios.isAxiosError<{ error?: unknown }>(error)) {
      const message = typeof error.response?.data?.error === 'string'
        ? error.response.data.error
        : error.response ? `Request failed (${error.response.status})` : 'The support service could not be reached.';
      throw new Error(message);
    }
    throw error;
  }
}

export function apiUrl() {
  return API_URL;
}
