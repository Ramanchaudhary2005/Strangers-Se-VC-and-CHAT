import { useCallback, useEffect, useRef, useState } from 'react'
import type { Socket } from 'socket.io-client'
import type { MatchPayload, TurnCredentials } from './callTypes'
type Signal = { description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit; ownerId?: string }

export function useSpacePartner(socket: Socket | null, match: MatchPayload | null) {
  const peerRef = useRef<RTCPeerConnection | null>(null)
  const ownerRef = useRef<string | null>(null)
  const makingOffer = useRef(false)
  const [stream, setStream] = useState<MediaStream | null>(null)
  const close = useCallback(() => { peerRef.current?.close(); peerRef.current = null; ownerRef.current = null; setStream(null) }, [])
  useEffect(() => {
    if (!socket || !match) return
    const ensurePeer = (ownerId: string, credentials?: TurnCredentials) => {
      if (peerRef.current && ownerRef.current === ownerId) return peerRef.current
      close()
      ownerRef.current = ownerId
      const iceServers: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }]
      if (credentials?.urls.length) iceServers.push({ urls: credentials.urls, username: credentials.username, credential: credentials.credential })
      const peer = new RTCPeerConnection({ iceServers })
      peerRef.current = peer
      peer.onicecandidate = (event) => { if (event.candidate) socket.emit('space:peer-signal', { ownerId, candidate: event.candidate.toJSON() }) }
      peer.ontrack = (event) => setStream(event.streams[0] ?? new MediaStream([event.track]))
      peer.onconnectionstatechange = () => { if (peer.connectionState === 'failed' || peer.connectionState === 'closed') close() }
      return peer
    }
    const onReady = ({ ownerId, turnCredentials }: { ownerId: string; turnCredentials: TurnCredentials }) => { ensurePeer(ownerId, turnCredentials) }
    const onSignal = async (signal: Signal) => {
      if (!signal.ownerId) return
      const peer = ensurePeer(signal.ownerId)
      try {
        if (signal.description) {
          const collision = makingOffer.current || peer.signalingState !== 'stable'
          if (collision && signal.description.type === 'offer') await peer.setLocalDescription({ type: 'rollback' })
          await peer.setRemoteDescription(signal.description)
          if (signal.description.type === 'offer') {
            await peer.setLocalDescription(await peer.createAnswer())
            socket.emit('space:peer-signal', { ownerId: signal.ownerId, description: peer.localDescription })
          }
        } else if (signal.candidate) await peer.addIceCandidate(signal.candidate).catch(() => undefined)
      } catch { /* Ignore signaling from a Space that has ended. */ }
    }
    const onEnded = () => close()
    const onPeerLeft = ({ ownerId }: { ownerId: string }) => { if (ownerRef.current === ownerId) close() }
    socket.on('space:peer-ready', onReady)
    socket.on('space:peer-signal', onSignal)
    socket.on('call:ended', onEnded)
    socket.on('space:peer-left', onPeerLeft)
    return () => { socket.off('space:peer-ready', onReady); socket.off('space:peer-signal', onSignal); socket.off('call:ended', onEnded); socket.off('space:peer-left', onPeerLeft); close() }
  }, [socket, match?.roomId, close])
  return stream
}
