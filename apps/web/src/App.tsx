import { useCallback, useEffect, useState } from 'react'
import { AudioLines, BookOpen, Check, ChevronDown, CircleHelp, Code2, Compass, Film, Gamepad2, Globe2, Heart, LockKeyhole, MapPin, MessageCircle, Mic2, Plus, Radio, ShieldCheck, Sparkles, UsersRound, Video, X } from 'lucide-react'
import { ChatMode, Distance, Gender, SelfGender, usePreferences } from './store'
import { useSocket } from './socket'
import ChatRoom from './ChatRoom'
import { MatchPayload } from './callTypes'
import { estimateFromWebcam } from './ai-estimator'
import SpacePage from './app/space/page'
import LegalPage from './app/legal/page'

const interests = [
  { name: 'Music', icon: AudioLines }, { name: 'Gaming', icon: Gamepad2 }, { name: 'Movies', icon: Film }, { name: 'Travel', icon: Compass }, { name: 'Art', icon: Sparkles },
  { name: 'Coding', icon: Code2 }, { name: 'Football', icon: Radio }, { name: 'Anime', icon: Heart }, { name: 'Books', icon: BookOpen }, { name: 'Fitness', icon: Plus },
]
const languages = ['English', 'Hindi', 'Tamil', 'Telugu', 'Gujarati', 'Bengali']
const modes: { id: ChatMode; title: string; description: string; Icon: typeof Video }[] = [
  { id: 'video', title: 'Video', description: 'Face to face', Icon: Video },
  { id: 'voice', title: 'Voice', description: 'Audio only', Icon: Mic2 },
  { id: 'text', title: 'Text', description: 'Type it out', Icon: MessageCircle },
]
type Modal = 'age' | 'friends' | null
type GeoLocation = { lat: number; lng: number } | null

function roundedLocation(position: GeolocationPosition): GeoLocation {
  return { lat: Math.round(position.coords.latitude * 100) / 100, lng: Math.round(position.coords.longitude * 100) / 100 }
}

export default function App() {
  const [path, setPath] = useState(window.location.pathname)
  const [matchData, setMatchData] = useState<MatchPayload | null>(null)
  const { socket } = useSocket()
  const navigate = useCallback((nextPath: string) => {
    window.history.pushState({}, '', nextPath)
    setPath(nextPath)
  }, [])
  const handleMatch = useCallback((match: MatchPayload) => { setMatchData(match); navigate('/chat') }, [navigate])
  useEffect(() => {
    const onPopState = () => {
      const nextPath = window.location.pathname
      if (path === '/chat' && nextPath !== '/chat') socket?.emit('call:end')
      setPath(nextPath)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [path, socket])
  if (path === '/space') return <SpacePage />
  if (path.startsWith('/legal/')) return <LegalPage path={path} />
  return path === '/chat' ? <ChatRoom navigate={navigate} initialMatch={matchData} onMatch={setMatchData} /> : <LandingPage onMatch={handleMatch} />
}

function LandingPage({ onMatch }: { onMatch: (match: MatchPayload) => void }) {
  const { mode, interests: selectedInterests, language, distance, gender, selfGender, setMode, toggleInterest, setLanguage, setDistance, setGender, setSelfGender } = usePreferences()
  const { socket, connected } = useSocket()
  const [modal, setModal] = useState<Modal>(null)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [ageConfirmed, setAgeConfirmed] = useState(() => localStorage.getItem('strangerly-age-confirmed') === 'true')
  const [online, setOnline] = useState(0)
  const [aiCheck, setAiCheck] = useState(() => localStorage.getItem('strangerly-ai-check') === 'true')
  const [friends, setFriends] = useState<{ deviceId: string; alias: string; online: boolean }[]>([])
  const [matching, setMatching] = useState(false)
  const [geo, setGeo] = useState<GeoLocation>(null)
  const [geoNote, setGeoNote] = useState('')
  useEffect(() => {
    const onCount = (payload: { count: number }) => setOnline(payload.count)
    const onFound = (match: MatchPayload) => { setMatching(false); onMatch(match) }
    socket?.on('presence:count', onCount)
    socket?.on('match:found', onFound)
    const loadFriends = () => socket?.emit('friends:list', (response: { friends?: { deviceId: string; alias: string; online: boolean }[] }) => setFriends(response?.friends ?? []))
    const onFriendAdded = () => loadFriends()
    const onFriendIncoming = ({ inviteId }: { inviteId: string }) => {
      if (window.confirm('A friend is inviting you to a call. Join now?')) socket?.emit('friend:respond', { inviteId, accept: true })
      else socket?.emit('friend:respond', { inviteId, accept: false })
    }
    socket?.on('friend:added', onFriendAdded); socket?.on('friend:incoming', onFriendIncoming)
    loadFriends()
    return () => { socket?.off('presence:count', onCount); socket?.off('match:found', onFound); socket?.off('friend:added', onFriendAdded); socket?.off('friend:incoming', onFriendIncoming) }
  }, [socket, onMatch])

  useEffect(() => {
    socket?.emit('friends:list', (response: { friends?: { deviceId: string; alias: string; online: boolean }[] }) => setFriends(response?.friends ?? []))
  }, [socket, online])

  function requestGeo(): Promise<GeoLocation> {
    if (distance === 'anywhere') return Promise.resolve(null)
    if (!navigator.geolocation) { setGeoNote('Location isnâ€™t available in this browser.'); return Promise.resolve(null) }
    return new Promise((resolve) => navigator.geolocation.getCurrentPosition((position) => {
      const rounded = roundedLocation(position)
      setGeo(rounded)
      setGeoNote('Using an approximate location, rounded to about 1.1 km.')
      resolve(rounded)
    }, () => {
      setGeoNote('Location permission is off. You can still browse anywhere.')
      resolve(null)
    }, { enableHighAccuracy: false, timeout: 8000, maximumAge: 60_000 }))
  }

  async function startChat(ageJustConfirmed = false) {
    if (!ageConfirmed && !ageJustConfirmed) { setModal('age'); return }
    if (!socket?.connected) { setGeoNote('Connectingâ€¦ try again in a moment.'); return }
    setMatching(true)
    setGeoNote('')
    const location = await requestGeo()
    let aiGender: 'male' | 'female' | 'unknown' = 'unknown'
    if (aiCheck || gender !== 'all') {
      try {
        const estimate = await estimateFromWebcam()
        aiGender = estimate.gender
        if (!estimate.ageAdultHeuristic) { setMatching(false); setGeoNote('The on-device age estimate could not confirm 18+. No frames were uploaded.'); return }
      } catch (error) {
        setMatching(false)
        setGeoNote(error instanceof Error ? `${error.message}. No frames were uploaded.` : 'The on-device check could not run. No frames were uploaded.')
        return
      }
    }
    socket.timeout(5000).emit('match:join', { mode, interests: selectedInterests, language, distance, gender, selfGender, aiGender, location }, (error: Error | null, response: { ok?: boolean; message?: string } | undefined) => {
      if (error || !response?.ok) { setMatching(false); setGeoNote(response?.message || 'Couldnâ€™t start matching. Please try again.') }
    })
  }

  function cancelMatch() {
    socket?.emit('match:cancel', () => setMatching(false))
    setMatching(false)
  }

  function confirmAge() {
    localStorage.setItem('strangerly-age-confirmed', 'true')
    setAgeConfirmed(true)
    setModal(null)
    void startChat(true)
  }

  function onGenderChange(value: Gender) { setGender(value) }

  return <div className="app-shell">
    <header className="topbar">
      <a className="brand" href="#top" aria-label="Stranger se Vc and Chat home"><span className="brand-mark"><span /><span /><span /></span><span className="brand-name">Stranger se Vc and Chat</span></a>
      <div className="header-right">
        <div className="online-pill" aria-label={`${online.toLocaleString()} people online`}><span className="live-dot" /><span className="online-value" key={online}>{online.toLocaleString()}</span><span className="online-label">online now</span></div>
        <button className="friends-button" onClick={() => setModal('friends')}><UsersRound size={17} /><span>Friends</span><span className="friends-count">{friends.length}</span></button>
      </div>
    </header>

    <main id="top">
      <section className="hero-layout">
        <div className="intro-column">
          <div className="eyebrow"><span className="eyebrow-spark">âœ³</span> YOUR NEXT GREAT CONVERSATION</div>
          <h1>Meet someone<br /><span>new today.</span></h1>
          <p className="intro-copy">No profiles. No pressure. Just real conversations with people you havenâ€™t met yet.</p>
          <div className="social-proof"><div className="avatar-stack"><span className="avatar av-one">A</span><span className="avatar av-two">R</span><span className="avatar av-three">M</span><span className="avatar av-four">S</span></div><span><b>{online.toLocaleString()}+</b> curious people are here</span></div>
          <div className="safe-note"><ShieldCheck size={15} /> A more thoughtful way to meet strangers</div>
        </div>

        <section className="setup-card" aria-label="Chat setup">
          <div className="card-heading"><div><div className="card-kicker">YOUR CALL, YOUR WAY</div><h2>How do you want to meet?</h2></div><span className="step-mark">01 <span>/ 02</span></span></div>
          <div className="mode-grid" role="group" aria-label="Chat mode">
            {modes.map(({ id, title, description, Icon }) => <button key={id} className={`mode-card ${mode === id ? 'selected' : ''}`} onClick={() => setMode(id)} aria-pressed={mode === id}>
              <span className="mode-icon"><Icon size={19} strokeWidth={1.8} /></span><span className="mode-copy"><b>{title}</b><small>{description}</small></span>{mode === id && <span className="mode-check"><Check size={12} /></span>}
            </button>)}
          </div>
          <div className="interests-heading"><div><h3>Find your kind of people</h3><p>Pick a few things youâ€™re into</p></div><span className="optional-label">OPTIONAL</span></div>
          <div className="interest-grid">
            {interests.map(({ name, icon: Icon }) => <button key={name} className={`interest-chip ${selectedInterests.includes(name) ? 'active' : ''}`} onClick={() => toggleInterest(name)} aria-pressed={selectedInterests.includes(name)}><Icon size={14} strokeWidth={1.8} />{name}</button>)}
          </div>
          <div className={`filter-panel ${filtersOpen ? 'expanded' : ''}`}>
            <button className="filter-toggle" onClick={() => setFiltersOpen((open) => !open)} aria-expanded={filtersOpen}><span className="filter-toggle-label"><span className="filter-icon"><SlidersIcon /></span><span>Fine-tune your match</span><span className="filter-count">{[language !== 'English', distance !== 'anywhere', gender !== 'all'].filter(Boolean).length || ''}</span></span><ChevronDown size={17} className="filter-chevron" /></button>
            {filtersOpen && <div className="filter-content">
              <div className="filter-row"><div className="filter-name"><Globe2 size={15} /><div><b>Language</b><small>Who you can talk with</small></div></div><div className="select-wrap"><select value={language} onChange={(event) => setLanguage(event.target.value)} aria-label="Language">{languages.map((item) => <option key={item}>{item}</option>)}</select><ChevronDown size={14} /></div></div>
              <div className="filter-row"><div className="filter-name"><MapPin size={15} /><div><b>Distance</b><small>{geo ? 'Approximate location is on' : 'Choose how far to look'}</small></div></div><div className="select-wrap"><select value={distance} onChange={(event) => { setDistance(event.target.value as Distance); setGeo(null); setGeoNote('') }} aria-label="Distance">{[['anywhere', 'Anywhere'], ['10km', 'Within 10 km'], ['50km', 'Within 50 km']].map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select><ChevronDown size={14} /></div></div>
              {distance !== 'anywhere' && <p className="location-note"><ShieldCheck size={13} /> Your coordinates are rounded to ~1.1 km before sharing.</p>}
              <div className="filter-row gender-row"><div className="filter-name"><UsersRound size={15} /><div><b>Who would you like to meet?</b><small>Choose who youâ€™re matched with</small></div></div><div className="gender-options">{(['all', 'women', 'men'] as Gender[]).map((value) => <button key={value} onClick={() => onGenderChange(value)} className={gender === value ? 'active' : ''}>{value === 'all' ? 'All' : value === 'women' ? 'Women' : 'Men'}</button>)}</div></div>
              <div className="filter-row"><div className="filter-name"><UsersRound size={15} /><div><b>Your gender</b><small>Optional; helps respect everyoneâ€™s filters</small></div></div><div className="select-wrap"><select value={selfGender} onChange={(event) => setSelfGender(event.target.value as SelfGender)} aria-label="Your gender"><option value="unspecified">Choose one</option><option value="woman">Woman</option><option value="man">Man</option><option value="nonbinary">Non-binary</option></select><ChevronDown size={14} /></div></div>
              <div className="filter-row"><div className="filter-name"><Sparkles size={15} /><div><b>On-device AI check</b><small>3 webcam frames estimate age and gender locally</small></div></div><button className={`switch ${aiCheck ? 'on' : ''}`} onClick={() => { const next = !aiCheck; setAiCheck(next); localStorage.setItem('strangerly-ai-check', String(next)) }} aria-label="Toggle on-device AI check"><span /></button></div>
              <p className="location-note"><LockKeyhole size={13} /> Optional estimate; images stay on this device and are never sent.</p>
            </div>}
          </div>
          <button className={`start-button ${matching ? 'is-matching' : ''}`} onClick={matching ? cancelMatch : () => { void startChat() }}>{matching ? <><span className="searching-spinner" /> Finding your person <span className="button-arrow">Ã—</span></> : <>Start chatting <span className="button-arrow">â†—</span></>}</button>
          <div className="under-cta"><span><ShieldCheck size={13} /> Your privacy comes first</span><span><span className="connection-dot" /> {connected ? 'Youâ€™re connected' : 'Connectingâ€¦'}</span></div>
          {geoNote && <p className="status-note" role="status">{geoNote}</p>}
          <div className="age-microcopy">By continuing, you confirm youâ€™re 18 or older.</div>
        </section>
      </section>
      <section className="bottom-strip"><div className="strip-item"><span className="strip-icon peach"><Heart size={17} /></span><div><b>Come as you are</b><small>Be yourself, meet someone new.</small></div></div><span className="strip-divider" /><div className="strip-item"><span className="strip-icon lilac"><ShieldCheck size={17} /></span><div><b>Keep it kind</b><small>Good conversations start with respect.</small></div></div><span className="strip-divider" /><div className="strip-item"><span className="strip-icon mint"><CircleHelp size={17} /></span><div><b>Youâ€™re in control</b><small>Leave any chat whenever you like.</small></div></div><div className="bottom-note">A little less scrolling.<br /><em>A lot more connecting.</em></div><nav className="landing-legal" aria-label="Legal information"><a href="/legal/terms">Terms</a><a href="/legal/privacy">Privacy</a><a href="/legal/safety">Safety</a><a href="/legal/grievance">Grievance</a></nav></section>
    </main>

    {modal === 'age' && <ModalShell onClose={() => setModal(null)}><div className="modal-icon age-icon"><ShieldCheck size={24} /></div><div className="modal-kicker">A QUICK CHECK-IN</div><h2>Before we say helloâ€¦</h2><p className="modal-body">Stranger se Vc and Chat is for adults. Please confirm that youâ€™re 18 years of age or older to continue.</p><button className="modal-primary" onClick={confirmAge}>Iâ€™m 18 or older <span>â†—</span></button><button className="modal-secondary" onClick={() => setModal(null)}>Iâ€™m under 18</button><p className="modal-foot"><LockKeyhole size={12} /> Your age confirmation stays on this device.</p></ModalShell>}
    {modal === 'friends' && <div className="drawer-backdrop" onClick={() => setModal(null)}><aside className="friends-drawer" onClick={(event) => event.stopPropagation()}><div className="drawer-head"><div><div className="modal-kicker">YOUR PEOPLE</div><h2>Friends <span>{friends.length}</span></h2></div><button className="icon-button" onClick={() => setModal(null)} aria-label="Close friends drawer"><X size={19} /></button></div>{friends.length ? <div className="friend-list">{friends.map((friend) => <div className="friend-row" key={friend.deviceId}><span className={`friend-presence ${friend.online ? 'online' : ''}`} /><div><b>{friend.alias}</b><small>{friend.online ? 'Online now' : 'Offline'}</small></div><button disabled={!friend.online} onClick={() => socket?.emit('friend:invite', { deviceId: friend.deviceId }, (response: { ok?: boolean; message?: string }) => { if (!response?.ok) setGeoNote(response?.message || 'Could not send invite.') })}>Call</button></div>)}</div> : <div className="friends-empty"><span className="empty-friends-icon"><UsersRound size={23} /></span><h3>Your next friend could be one hello away.</h3><p>When a conversation clicks, tap Keep in touch together to add them here.</p><button className="modal-primary" onClick={() => setModal(null)}>Meet someone new <span>â†—</span></button></div>}<div className="drawer-foot"><ShieldCheck size={14} /> Friends are always by mutual choice.</div></aside></div>}
  </div>
}

function SlidersIcon() { return <svg width="17" height="17" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M3 6h14M3 14h14M7 4v4m6 4v4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg> }


function ModalShell({ children, onClose, wide = false }: { children: React.ReactNode; onClose: () => void; wide?: boolean }) {
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose() }}><section className={`modal-card ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true"><button className="icon-button modal-close" onClick={onClose} aria-label="Close"><X size={18} /></button>{children}</section></div>
}
