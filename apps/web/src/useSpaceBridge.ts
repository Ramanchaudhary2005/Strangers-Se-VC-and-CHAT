import { useCallback, useEffect, useRef, useState } from 'react'
import type { Socket } from 'socket.io-client'
import type { MatchPayload } from './callTypes'
import { capVideoSenderBitrate } from './rtc'

export function useSpaceBridge(socket: Socket | null, match: MatchPayload | null, mirrorStream: MediaStream | null) {
  const peerRef = useRef<RTCPeerConnection | null>(null)
  const mirrorSenders = useRef<RTCRtpSender[]>([])
  const makingOffer = useRef(false)
  const [connected, setConnected] = useState(false)

  const close = useCallback(() => {
    peerRef.current?.close(); peerRef.current = null
    mirrorSenders.current = []
    setConnected(false)
  }, [])

  useEffect(() => {
    if (!socket || !match) return
    const ensurePeer = () => {
      if (peerRef.current) return peerRef.current
      const iceServers: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }]
      if (match.turnCredentials.urls.length) iceServers.push({ urls: match.turnCredentials.urls, username: match.turnCredentials.username, credential: match.turnCredentials.credential })
      const peer = new RTCPeerConnection({ iceServers })
      peerRef.current = peer
      peer.onicecandidate = (event) => { if (event.candidate) socket.emit('space:signal', { candidate: event.candidate.toJSON() }) }
      peer.onconnectionstatechange = () => setConnected(peer.connectionState === 'connected')
      peer.onnegotiationneeded = async () => {
        if (makingOffer.current || peer.signalingState !== 'stable') return
        try {
          makingOffer.current = true
          await peer.setLocalDescription(await peer.createOffer())
          socket.emit('space:signal', { description: peer.localDescription })
        } catch { /* Space will reconnect if negotiation fails. */ }
        finally { makingOffer.current = false }
      }
      return peer
    }
    const onJoined = () => {
      const peer = ensurePeer()
      const stream = mirrorStream
      if (stream) for (const track of stream.getTracks()) { const sender = peer.addTrack(track, stream); mirrorSenders.current.push(sender); void capVideoSenderBitrate(sender) }
    }
    const onSignal = async ({ description, candidate }: { description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit }) => {
      const peer = ensurePeer()
      try {
        if (description) {
          const collision = makingOffer.current || peer.signalingState !== 'stable'
          if (collision && description.type === 'offer') await peer.setLocalDescription({ type: 'rollback' })
          await peer.setRemoteDescription(description)
          if (description.type === 'offer') {
            await peer.setLocalDescription(await peer.createAnswer())
            socket.emit('space:signal', { description: peer.localDescription })
          }
        } else if (candidate) await peer.addIceCandidate(candidate).catch(() => undefined)
      } catch { /* Ignore stale signaling after a Space disconnect. */ }
    }
    const onLeft = () => { close() }
    socket.on('space:joined', onJoined)
    socket.on('space:signal', onSignal)
    socket.on('space:ended', onLeft)
    socket.on('space:left', onLeft)
    return () => {
      socket.off('space:joined', onJoined); socket.off('space:signal', onSignal)
      socket.off('space:ended', onLeft); socket.off('space:left', onLeft)
      close()
    }
  }, [socket, match?.roomId, close])

  useEffect(() => {
    const peer = peerRef.current
    if (!peer || !mirrorStream) return
    const currentIds = new Set(mirrorStream.getTracks().map((track) => track.id))
    for (const sender of [...mirrorSenders.current]) {
      if (sender.track && !currentIds.has(sender.track.id)) {
        peer.removeTrack(sender)
        mirrorSenders.current = mirrorSenders.current.filter((item) => item !== sender)
      }
    }
    for (const track of mirrorStream.getTracks()) {
      if (!mirrorSenders.current.some((sender) => sender.track?.id === track.id)) { const sender = peer.addTrack(track, mirrorStream); mirrorSenders.current.push(sender); void capVideoSenderBitrate(sender) }
    }
  }, [mirrorStream])

  return { connected, close }
}
