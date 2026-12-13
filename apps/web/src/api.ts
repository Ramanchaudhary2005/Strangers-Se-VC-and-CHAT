const apiBase = (import.meta.env.NEXT_PUBLIC_API_URL || import.meta.env.VITE_API_URL || '').replace(/\/+$/, '')
const socketBase = (import.meta.env.NEXT_PUBLIC_WS_URL || '').replace(/\/+$/, '')

export function apiOrigin() {
  return socketBase || apiBase || undefined
}

export function apiUrl(path: string) {
  return `${apiBase}${path.startsWith('/') ? path : `/${path}`}`
}

export function apiFetch(input: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  const deviceToken = localStorage.getItem('strangerly-device-token')
  if (deviceToken && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${deviceToken}`)
  return fetch(apiUrl(input), { ...init, headers, credentials: 'include' })
}
