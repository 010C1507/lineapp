import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { getSocket } from '../socket';
import { Avatar } from './Avatar';

// ICE servers: public STUN by default. For calls across strict NATs add a TURN
// server at build time with VITE_TURN_URL / VITE_TURN_USERNAME / VITE_TURN_CREDENTIAL.
const iceServers: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
if (import.meta.env.VITE_TURN_URL) {
  iceServers.push({
    urls: import.meta.env.VITE_TURN_URL,
    username: import.meta.env.VITE_TURN_USERNAME,
    credential: import.meta.env.VITE_TURN_CREDENTIAL,
  });
}

type Phase = 'idle' | 'calling' | 'incoming' | 'connecting' | 'active';
interface Peer { id: string; name: string; pictureUrl: string | null }
export interface CallHandle { start: (roomId: string, peer: Peer, video: boolean) => void }

export const CallManager = forwardRef<CallHandle, { resolvePeer: (userId: string) => Peer }>(({ resolvePeer }, ref) => {
  const [phase, setPhase] = useState<Phase>('idle');
  const [peer, setPeer] = useState<Peer | null>(null);
  const [video, setVideo] = useState(false);
  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const roomRef = useRef('');
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localRef = useRef<MediaStream | null>(null);
  const pendingIce = useRef<RTCIceCandidateInit[]>([]);
  const localVideo = useRef<HTMLVideoElement>(null);
  const remoteVideo = useRef<HTMLVideoElement>(null);
  const remoteAudio = useRef<HTMLAudioElement>(null);
  const phaseRef = useRef<Phase>('idle');
  phaseRef.current = phase;

  const emit = (ev: string, extra: object = {}) => {
    getSocket().emit(ev, { roomId: roomRef.current, toUserId: peerRef.current?.id, ...extra });
  };
  const peerRef = useRef<Peer | null>(null);
  peerRef.current = peer;

  const cleanup = () => {
    pcRef.current?.close(); pcRef.current = null;
    localRef.current?.getTracks().forEach((t) => t.stop()); localRef.current = null;
    pendingIce.current = [];
    setPhase('idle'); setPeer(null); setMuted(false); setCamOff(false); setElapsed(0);
  };

  const getMedia = async (v: boolean) => {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true, video: v });
    localRef.current = s;
    if (localVideo.current) localVideo.current.srcObject = s;
    return s;
  };

  const makePc = (stream: MediaStream) => {
    const pc = new RTCPeerConnection({ iceServers });
    stream.getTracks().forEach((t) => pc.addTrack(t, stream));
    pc.onicecandidate = (e) => { if (e.candidate) emit('call:signal', { candidate: e.candidate.toJSON() }); };
    pc.ontrack = (e) => {
      const [rs] = e.streams;
      if (remoteVideo.current) remoteVideo.current.srcObject = rs;
      if (remoteAudio.current) remoteAudio.current.srcObject = rs;
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') setPhase('active');
      if (pc.connectionState === 'failed') { emit('call:end'); cleanup(); }
    };
    pcRef.current = pc;
    return pc;
  };

  useImperativeHandle(ref, () => ({
    start: async (roomId, p, v) => {
      if (phaseRef.current !== 'idle') return;
      roomRef.current = roomId; peerRef.current = p;
      setPeer(p); setVideo(v); setPhase('calling');
      try {
        await getMedia(v);
        getSocket().emit('call:invite', { roomId, toUserId: p.id, video: v });
      } catch {
        alert('Cannot access microphone/camera');
        cleanup();
      }
    },
  }));

  useEffect(() => {
    const s = getSocket();
    const onInvite = (e: { roomId: string; fromUserId: string; video: boolean }) => {
      if (phaseRef.current !== 'idle') {
        s.emit('call:reject', { roomId: e.roomId, toUserId: e.fromUserId, reason: 'busy' });
        return;
      }
      roomRef.current = e.roomId;
      const p = resolvePeer(e.fromUserId);
      peerRef.current = p;
      setPeer(p); setVideo(e.video); setPhase('incoming');
    };
    const onAccept = async () => {
      if (phaseRef.current !== 'calling' || !localRef.current) return;
      setPhase('connecting');
      const pc = makePc(localRef.current);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      emit('call:signal', { sdp: offer });
    };
    const onSignal = async (e: { sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit }) => {
      const pc = pcRef.current;
      if (!pc) return;
      if (e.sdp) {
        await pc.setRemoteDescription(e.sdp);
        for (const c of pendingIce.current) await pc.addIceCandidate(c).catch(() => {});
        pendingIce.current = [];
        if (e.sdp.type === 'offer') {
          const ans = await pc.createAnswer();
          await pc.setLocalDescription(ans);
          emit('call:signal', { sdp: ans });
        }
      } else if (e.candidate) {
        if (pc.remoteDescription) await pc.addIceCandidate(e.candidate).catch(() => {});
        else pendingIce.current.push(e.candidate);
      }
    };
    const onEnd = () => cleanup();
    s.on('call:invite', onInvite); s.on('call:accept', onAccept); s.on('call:signal', onSignal);
    s.on('call:reject', onEnd); s.on('call:end', onEnd);
    return () => {
      s.off('call:invite', onInvite); s.off('call:accept', onAccept); s.off('call:signal', onSignal);
      s.off('call:reject', onEnd); s.off('call:end', onEnd);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvePeer]);

  useEffect(() => {
    if (phase !== 'active') return;
    const t = setInterval(() => setElapsed((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [phase]);

  const accept = async () => {
    try {
      const stream = await getMedia(video);
      makePc(stream);
      setPhase('connecting');
      emit('call:accept');
    } catch {
      alert('Cannot access microphone/camera');
      emit('call:reject'); cleanup();
    }
  };
  const hangup = () => { emit(phase === 'incoming' ? 'call:reject' : 'call:end'); cleanup(); };

  if (phase === 'idle' || !peer) return null;
  const label = { calling: 'Calling…', incoming: `Incoming ${video ? 'video' : 'voice'} call`, connecting: 'Connecting…', active: `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`, idle: '' }[phase];
  return (
    <div className={`call-overlay ${video ? 'video' : ''}`}>
      {video && <video ref={remoteVideo} className="remote-video" autoPlay playsInline />}
      {video && <video ref={localVideo} className="local-video" autoPlay playsInline muted />}
      <audio ref={remoteAudio} autoPlay />
      <div className="call-info">
        <Avatar id={peer.id} name={peer.name} url={peer.pictureUrl} size={96} />
        <h2>{peer.name}</h2>
        <p>{label}</p>
      </div>
      <div className="call-controls">
        {phase === 'incoming' ? (
          <>
            <button className="call-btn accept" onClick={accept}>Accept</button>
            <button className="call-btn end" onClick={hangup}>Decline</button>
          </>
        ) : (
          <>
            <button className="call-btn" onClick={() => { localRef.current?.getAudioTracks().forEach((t) => (t.enabled = muted)); setMuted(!muted); }}>{muted ? 'Unmute' : 'Mute'}</button>
            {video && <button className="call-btn" onClick={() => { localRef.current?.getVideoTracks().forEach((t) => (t.enabled = camOff)); setCamOff(!camOff); }}>{camOff ? 'Camera on' : 'Camera off'}</button>}
            <button className="call-btn end" onClick={hangup}>End</button>
          </>
        )}
      </div>
    </div>
  );
});
