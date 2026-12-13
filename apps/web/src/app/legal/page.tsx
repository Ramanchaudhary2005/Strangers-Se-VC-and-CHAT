import './legal.css'

type LegalPageId = 'terms' | 'privacy' | 'safety' | 'grievance'
const pages: Record<LegalPageId, { title: string; updated: string }> = {
  terms: { title: 'Terms of Service', updated: 'Effective date: configure before launch' },
  privacy: { title: 'Privacy Notice', updated: 'Effective date: configure before launch' },
  safety: { title: 'Safety Guidelines', updated: 'Effective date: configure before launch' },
  grievance: { title: 'Grievance Officer', updated: 'India contact and complaint process' },
}

export default function LegalPage({ path }: { path: string }) {
  const pageId = (path.split('/').at(-1) || 'terms') as LegalPageId
  const id = pageId in pages ? pageId : 'terms'
  const page = pages[id]
  const officerName = import.meta.env.VITE_GRIEVANCE_OFFICER_NAME || ''
  const officerEmail = import.meta.env.VITE_GRIEVANCE_OFFICER_EMAIL || ''
  const officerAddress = import.meta.env.VITE_GRIEVANCE_OFFICER_ADDRESS || ''
  return <main className="legal-page">
    <header className="legal-header"><a href="/" className="legal-brand">Stranger se Vc and Chat</a><nav aria-label="Legal pages"><a href="/legal/terms">Terms</a><a href="/legal/privacy">Privacy</a><a href="/legal/safety">Safety</a><a href="/legal/grievance">Grievance</a></nav></header>
    <article className="legal-content"><div className="legal-eyebrow">STRANGER SE VC AND CHAT · INDIA</div><h1>{page.title}</h1><p className="legal-updated">{page.updated}</p>
      {id === 'terms' && <>
        <p>Stranger se Vc and Chat provides anonymous, real-time conversations for adults. By using the service, you confirm that you are at least 18 and agree to these terms and the Safety Guidelines.</p>
        <h2>Anonymous browser identity</h2><p>Stranger se Vc and Chat does not require an account. A signed device token stored by this browser supports calls, blocks, moderation, and mutual friendships. Clearing site data or changing browsers can remove access to that identity.</p>
        <h2>Acceptable use</h2><p>Do not use Stranger se Vc and Chat to threaten, harass, exploit, impersonate, distribute unlawful material, or contact minors. We may limit access, remove a user from a call, or block a device to protect people and the service.</p>
        <h2>Availability and liability</h2><p>Calls depend on your device, network, browser permissions, and peer connectivity. We provide the service subject to applicable law and may change or suspend features to address safety, security, or operational needs.</p>
        <h2>Contact</h2><p>For support or complaints, use the Grievance Officer contact on the <a href="/legal/grievance">Grievance page</a>.</p>
      </>}
      {id === 'privacy' && <>
        <p>This notice describes information used to operate Stranger se Vc and Chat without user accounts.</p>
        <h2>Information we use</h2><p>A signed anonymous device token identifies this browser to matchmaking, blocks, moderation, and mutual friendships. We process connection metadata including an HMAC-hashed IP subnet for abuse prevention, call and queue state, reports, and block pairs.</p>
        <h2>Camera, microphone, and AI</h2><p>Camera and microphone media are used for your call through WebRTC. If you opt into the on-device AI check or a gender filter, three webcam frames are analyzed in your browser by a Web Worker. Those frames are not uploaded to Stranger se Vc and Chat. Only the resulting category is sent with the queue request.</p>
        <h2>Screen sharing and peer connections</h2><p>When you use Stranger se Vc and Chat Space or screen sharing, media travels through WebRTC peer connections. Signaling messages help establish the connection; the Stranger se Vc and Chat server does not receive the screen video stream.</p>
        <h2>Retention and choices</h2><p>Active queue and call data expire automatically. Reports and blocks may be retained as needed for the service, fraud prevention, and legal obligations. You can stop using the service and clear local browser data.</p>
        <h2>Contact</h2><p>Privacy and data requests can be sent to the Grievance Officer listed on the <a href="/legal/grievance">Grievance page</a>.</p>
      </>}
      {id === 'safety' && <>
        <p>Stranger se Vc and Chat is for adults 18 and older. Treat people with respect and leave any call that feels uncomfortable.</p>
        <h2>Not allowed</h2><ul><li>Nudity or sexual content involving anyone under 18.</li><li>Harassment, threats, hate, stalking, coercion, or unwanted sexual conduct.</li><li>Spam, scams, impersonation, or attempts to expose someone’s identity.</li><li>Sharing another person’s private or identifying information without permission.</li></ul>
        <h2>Report and block</h2><p>Use Report &amp; Block during a call and choose Nudity / Explicit, Harassment, Underage, or Spam. Blocks prevent future matchmaking between the devices. Multiple distinct reports may trigger an automatic device and network-subnet ban. Contact the Grievance Officer for urgent safety complaints or concerns that need follow-up.</p>
        <h2>Immediate danger</h2><p>If someone is in immediate danger, contact local emergency services. Do not use Stranger se Vc and Chat as an emergency-response service.</p>
      </>}
      {id === 'grievance' && <>
        <p>Use this page to submit a complaint about Stranger se Vc and Chat, its content, or its handling of a report. Include the date, relevant device/browser details, and enough context for us to investigate. Avoid sending passwords, payment credentials, or unnecessary sensitive information.</p>
        <section className={`grievance-contact ${officerName && officerEmail ? '' : 'needs-configuration'}`}><h2>Grievance Officer</h2>
          {officerName && <p><b>Name:</b> {officerName}</p>}{officerEmail && <p><b>Email:</b> <a href={`mailto:${officerEmail}`}>{officerEmail}</a></p>}{officerAddress && <p><b>Postal address:</b> {officerAddress}</p>}
          {(!officerName || !officerEmail) && <p><b>Contact details are not configured.</b> The operator must set VITE_GRIEVANCE_OFFICER_NAME and VITE_GRIEVANCE_OFFICER_EMAIL before publishing this page.</p>}
        </section>
        <h2>Complaint handling</h2><p>We will acknowledge grievances within 24 hours and resolve them within seven days. Certain content complaints have shorter timelines under the applicable rules, including two hours for specified complaints involving private-area imagery, nudity, sexual acts, or impersonation. Please identify the relevant call or communication and the requested action. See the current <a href="https://www.meity.gov.in/static/uploads/2026/02/550681ab908f8afb135b0ad42816a1c9.pdf" target="_blank" rel="noreferrer">MeitY-published Rules</a>.</p>
        <p className="legal-note">The operator must appoint and publish the named India-based contact and confirm which statutory timelines apply to the service before launch.</p>
      </>}
      <nav className="legal-next" aria-label="More legal information"><a href="/legal/terms">Terms</a><a href="/legal/privacy">Privacy</a><a href="/legal/safety">Safety Guidelines</a><a href="/legal/grievance">Grievance Officer</a></nav>
    </article>
  </main>
}
