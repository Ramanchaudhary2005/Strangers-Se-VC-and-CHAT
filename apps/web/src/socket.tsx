import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { io, Socket } from 'socket.io-client'
import { apiFetch, apiOrigin } from './api'

type SocketState = { socket: Socket | null; connected: boolean }
const SocketContext = createContext<SocketState>({ socket: null, connected: false })

export function SocketProvider({ children }: { children: ReactNode }) {
  const [socket, setSocket] = useState<Socket | null>(null)
  const [connected, setConnected] = useState(false)
  useEffect(() => {
    let activeSocket: Socket | null = null
    let alive = true
    const bind = (deviceToken: string) => {
      if (!alive) return
      activeSocket = io(apiOrigin(), { auth: { token: deviceToken }, withCredentials: true, reconnection: true })
      setSocket(activeSocket)
      activeSocket.on('connect', () => setConnected(true))
      activeSocket.on('disconnect', () => setConnected(false))
      activeSocket.on('connect_error', () => setConnected(false))
    }
    void apiFetch('/api/identity').then(async (response) => {
      if (!response.ok) throw new Error('Identity unavailable')
      const { deviceToken } = await response.json() as { deviceToken: string }
      localStorage.setItem('strangerly-device-token', deviceToken)
      bind(deviceToken)
    }).catch(() => {
      const fallback = localStorage.getItem('strangerly-device-token')
      if (fallback) bind(fallback)
    })
    return () => { alive = false; activeSocket?.disconnect() }
  }, [])
  return <SocketContext.Provider value={{ socket, connected }}>{children}</SocketContext.Provider>
}

export function useSocket() { return useContext(SocketContext) }
