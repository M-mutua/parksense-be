import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { ArrowRight, Car, Check, Clock3, MapPin, Menu, RefreshCw, Search, Sparkles, Ticket as TicketIcon, UserRound, WalletCards, type LucideIcon } from 'lucide-react'
import type { BayStatusRecord, Location, ParkingApi, Ticket, TicketStatus } from './domain/types'

type FlowStep = 'find' | 'reserve' | 'park' | 'pay' | 'complete'

const steps: Array<{ id: FlowStep; label: string; short: string }> = [
  { id: 'find', label: 'Find a spot', short: '01' },
  { id: 'reserve', label: 'Reserve', short: '02' },
  { id: 'park', label: 'Park', short: '03' },
  { id: 'pay', label: 'Pay & go', short: '04' },
]

const ACTIVE_TICKET_STORAGE_KEY = 'parksense.active_ticket_id'

function readActiveTicketId() {
  try {
    return window.sessionStorage.getItem(ACTIVE_TICKET_STORAGE_KEY)
  } catch {
    return null
  }
}

function saveActiveTicketId(ticketId: string) {
  try {
    window.sessionStorage.setItem(ACTIVE_TICKET_STORAGE_KEY, ticketId)
  } catch { /* session storage may be unavailable in privacy-restricted browsers */ }
}

function clearActiveTicketId() {
  try {
    window.sessionStorage.removeItem(ACTIVE_TICKET_STORAGE_KEY)
  } catch { /* session storage may be unavailable in privacy-restricted browsers */ }
}

const dashboardImages = {
  find: '/images/locations/dashboard/find-parking.jpg',
  reserve: '/images/locations/dashboard/reserve-parking.jpg',
  park: '/images/locations/dashboard/park-session.jpg',
  fallback: '/images/locations/parking-gate-day.png',
} as const

const locationImage = (name: string) => name === 'West Side Mall' ? dashboardImages.find : name === 'Sarit Centre' ? dashboardImages.reserve : name === 'Lanet Fresh Supermarket' ? dashboardImages.park : dashboardImages.fallback
const carouselImages = ['/images/locations/parking-gate-day.png', '/images/locations/smart-parking.jpg', '/images/locations/west-side-mall.jpg', '/images/locations/sarit-centre.jpg'] as const

const iconSet: Record<'arrow' | 'car' | 'check' | 'clock' | 'location' | 'refresh' | 'search' | 'spark' | 'ticket' | 'wallet' | 'menu' | 'user', LucideIcon> = {
  arrow: ArrowRight, car: Car, check: Check, clock: Clock3, location: MapPin, refresh: RefreshCw, search: Search, spark: Sparkles, ticket: TicketIcon, wallet: WalletCards, menu: Menu, user: UserRound,
}

function Icon({ name, size = 20, className = '' }: { name: keyof typeof iconSet; size?: number; className?: string }) {
  const Component = iconSet[name]
  return <Component size={size} strokeWidth={1.8} className={className} aria-hidden="true" />
}

function formatCountdown(value: string | null, now: number) {
  if (!value) return '--:--'
  const remaining = Math.max(0, new Date(value).getTime() - now)
  const minutes = Math.floor(remaining / 60_000)
  const seconds = Math.floor((remaining % 60_000) / 1000)
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

function editDistance(left: string, right: string) {
  const row = Array.from({ length: right.length + 1 }, (_, index) => index)
  for (let i = 1; i <= left.length; i += 1) {
    let diagonal = row[0]
    row[0] = i
    for (let j = 1; j <= right.length; j += 1) {
      const above = row[j]
      row[j] = left[i - 1] === right[j - 1] ? diagonal : 1 + Math.min(diagonal, above, row[j - 1])
      diagonal = above
    }
  }
  return row[right.length]
}

function matchesLocation(location: Location, query: string) {
  const search = query.trim().toLowerCase()
  if (!search) return true
  const words = `${location.name} ${location.city} ${location.type}`.toLowerCase().split(/\s+/)
  return words.some((word) => word.includes(search) || editDistance(word, search) <= Math.max(1, Math.floor(search.length * 0.35)))
}

function statusLabel(status: TicketStatus) {
  return ({ issued: 'Ticket issued', reserved: 'Bay reserved', parked: 'Vehicle parked', exited: 'Ready to pay', paid: 'Session complete', expired: 'Reservation expired' })[status]
}

function issuedTicket(locationId: string, result: Pick<Ticket, 'ticket_id' | 'ticket_no'>): Ticket {
  return { ...result, location_id: locationId, bay_id: null, bay_label: null, status: 'issued', entered_at: new Date().toISOString(), reserved_until: null, parked_at: null, exited_at: null, amount_kes: null, payment_status: null }
}

function App({ api }: { api: ParkingApi }) {
  const [locations, setLocations] = useState<Location[]>([])
  const [selectedLocation, setSelectedLocation] = useState('')
  const [bays, setBays] = useState<BayStatusRecord[]>([])
  const [ticket, setTicket] = useState<Ticket | null>(null)
  const [selectedBay, setSelectedBay] = useState<BayStatusRecord | null>(null)
  const [step, setStep] = useState<FlowStep>('find')
  const [now, setNow] = useState(Date.now())
  const [amount, setAmount] = useState<number | null>(null)
  const [phone, setPhone] = useState('')
  const [payState, setPayState] = useState<'idle' | 'sending' | 'waiting'>('idle')
  const [payStartedAt, setPayStartedAt] = useState(0)
  const [searchQuery, setSearchQuery] = useState('')
  const [topSearchFocused, setTopSearchFocused] = useState(false)
  const [notice, setNotice] = useState<{ tone: 'success' | 'error' | 'info'; text: string } | null>(null)
  const [loading, setLoading] = useState(true)
  const [resumeTicketId] = useState(() => readActiveTicketId())
  const [resumeAttempted, setResumeAttempted] = useState(false)

  const location = locations.find((item) => item.id === selectedLocation)
  const activeBay = bays.find((bay) => bay.bay_id === ticket?.bay_id) ?? selectedBay
  const availableCount = bays.filter((bay) => bay.status === 'free').length
  const filteredLocations = useMemo(() => locations.filter((item) => matchesLocation(item, searchQuery)), [locations, searchQuery])
  const carouselCards = carouselImages.map((image, index) => ({ location: locations[index] ?? null, image }))

  const refresh = async (locationId = selectedLocation) => {
    if (!locationId) return
    try { setBays(await api.listBayStatus(locationId)) } catch { setNotice({ tone: 'error', text: 'Availability is temporarily unavailable. Try again.' }) }
  }

  useEffect(() => {
    api.listLocations().then((items) => { setLocations(items); setSelectedLocation(items[0]?.id ?? ''); setLoading(false) }).catch(() => { setNotice({ tone: 'error', text: 'Parking locations could not be loaded.' }); setLoading(false) })
  }, [api])

  useEffect(() => {
    if (resumeAttempted) return
    setResumeAttempted(true)
    if (!resumeTicketId) return

    let cancelled = false
    void api.getTicket(resumeTicketId).then((latest) => {
      if (cancelled) return
      setTicket(latest)
      setSelectedLocation(latest.location_id)
      setAmount(latest.amount_kes)
      if (latest.status === 'paid') setStep('complete')
      else if (latest.status === 'exited') {
        setStep('pay')
        if (latest.payment_status === 'pending') {
          setPayStartedAt(Date.now())
          setPayState('waiting')
        }
      }
      else if (latest.status === 'reserved' || latest.status === 'parked') setStep('park')
      else if (latest.status === 'issued') setStep('reserve')
      else {
        clearActiveTicketId()
        setSelectedBay(null)
        setStep('find')
      }
    }).catch(() => {
      clearActiveTicketId()
    })
    return () => { cancelled = true }
  }, [api, resumeAttempted, resumeTicketId])

  useEffect(() => { void refresh() }, [selectedLocation])
  useEffect(() => {
    const timer = window.setInterval(() => { setNow(Date.now()); void refresh() }, 3000)
    return () => window.clearInterval(timer)
  }, [ticket, selectedLocation])

  // Follow the ticket once a bay is reserved: sensor events move it to "exited",
  // then payment moves it to "paid". PayHero is re-checked server-side while waiting.
  useEffect(() => {
    const ticketId = ticket?.ticket_id
    if (!ticketId || (step !== 'park' && step !== 'pay')) return
    let cancelled = false
    const poll = async () => {
      try {
        if (payState === 'waiting') await api.checkPayment(ticketId)
        const latest = await api.getTicket(ticketId)
        if (cancelled) return
        setTicket((current) => {
          if (!current || current.ticket_id !== ticketId) return current
          const merged = { ...latest, bay_label: current.bay_label ?? latest.bay_label }
          return JSON.stringify(merged) === JSON.stringify(current) ? current : merged
        })
        if (latest.status === 'exited' && latest.amount_kes === 0) { await api.settleFreeExit(ticketId); return }
        if (latest.status === 'exited') { setAmount(latest.amount_kes); setStep('pay') }
        if (latest.status === 'paid') { setAmount(latest.amount_kes ?? 0); setPayState('idle'); setStep('complete') }
        if (latest.status === 'expired') { clearActiveTicketId(); setNotice({ tone: 'error', text: 'Your reservation expired. Start a new ticket to reserve a bay.' }); setTicket(null); setSelectedBay(null); setStep('find') }
        if (payState === 'waiting' && latest.payment_status === 'failed') {
          setPayState('idle'); setNotice({ tone: 'error', text: 'The M-Pesa payment was cancelled or did not go through. You can try again.' })
        } else if (payState === 'waiting' && Date.now() - payStartedAt > 120000) {
          setPayState('idle'); setNotice({ tone: 'error', text: 'We did not receive a payment confirmation. If money left your account, wait a minute and refresh before retrying.' })
        }
      } catch { /* keep the last known state; the next poll retries */ }
    }
    void poll()
    const timer = window.setInterval(() => void poll(), 3000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [api, ticket?.ticket_id, step, payState, payStartedAt])

  const payNow = async () => {
    if (!ticket) return
    setNotice(null); setPayState('sending')
    try {
      const confirmedAmount = await api.startPayment(ticket.ticket_id, phone)
      setAmount(confirmedAmount)
      setPayStartedAt(Date.now()); setPayState('waiting')
      setNotice({ tone: 'info', text: 'Check your phone and enter your M-Pesa PIN to approve the payment.' })
    } catch (error) {
      setPayState('idle'); setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'We could not start the M-Pesa payment.' })
    }
  }

  const createTicket = async () => {
    if (!selectedLocation) return
    setNotice(null)
    try {
      const result = await api.issueTicket(selectedLocation)
      saveActiveTicketId(result.ticket_id)
      setTicket(issuedTicket(selectedLocation, result)); setSelectedBay(null); setStep('reserve'); setNotice({ tone: 'success', text: 'Ticket created. Choose a free bay before you arrive.' })
    } catch (error) { setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Unable to create a ticket.' }) }
  }

  const reserveBay = async (bay: BayStatusRecord) => {
    if (!ticket) { setNotice({ tone: 'info', text: 'Create a parking ticket first.' }); return }
    setNotice(null)
    try {
      const deadline = await api.reserveBay(ticket.ticket_id, bay.bay_id)
      setTicket({ ...ticket, bay_id: bay.bay_id, bay_label: bay.label, status: 'reserved', reserved_until: deadline }); setSelectedBay({ ...bay, status: 'reserved', reserved_until: deadline }); setStep('park'); setNotice({ tone: 'success', text: `${bay.label} is reserved for you.` }); await refresh()
    } catch (error) { setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'That bay is no longer available.' }); await refresh() }
  }

  const reset = () => { clearActiveTicketId(); setTicket(null); setSelectedBay(null); setAmount(null); setPayState('idle'); setStep('find'); setNotice({ tone: 'info', text: 'Ready to start a new parking session.' }); void refresh() }

  const chooseLocation = async (nextLocation: Location | null) => {
    if (!nextLocation) {
      setStep('find')
      window.setTimeout(() => document.getElementById('booking')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0)
      return
    }
    setNotice(null)
    clearActiveTicketId()
    setSelectedLocation(nextLocation.id)
    setTicket(null); setSelectedBay(null); setAmount(null); setStep('find')
    try {
      const result = await api.issueTicket(nextLocation.id)
      saveActiveTicketId(result.ticket_id)
      setTicket(issuedTicket(nextLocation.id, result))
      setBays(await api.listBayStatus(nextLocation.id))
      setStep('reserve')
      setNotice({ tone: 'success', text: 'Ticket created. Choose a free bay to reserve.' })
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Unable to open the reservation page.' })
    }
    window.setTimeout(() => document.getElementById('booking')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0)
  }

  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    document.getElementById('locations')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const progressIndex = Math.max(0, steps.findIndex((item) => item.id === step))
  const totalBays = bays.length
  const locationCopy = location ? `${location.name} · ${location.city}` : 'Select a location'

  return <div className="app-shell">
    <header className="topbar page-width">
      <button className="brand" onClick={() => { setStep('find'); window.scrollTo({ top: 0, behavior: 'smooth' }) }} aria-label="ParkSense home"><img className="brand-logo" src="/images/parksense-logo.png" alt="ParkSense" /></button>
      <nav className="topnav" aria-label="Main navigation"><a href="#how-it-works">How it works</a><a href="#locations">Locations</a><a href="#help">Help</a></nav>
      <form className="top-search" onSubmit={submitSearch} onFocus={() => setTopSearchFocused(true)} onBlur={() => window.setTimeout(() => setTopSearchFocused(false), 120)}><Icon name="search" size={16} /><input value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder="Search parking locations" aria-label="Search parking locations" autoComplete="off" />{topSearchFocused && searchQuery.trim() && <div className="top-search-results" role="listbox" aria-label="Available parking locations">{filteredLocations.length > 0 ? filteredLocations.map((item) => <button type="button" role="option" className="top-search-result" key={item.id} onMouseDown={(event) => event.preventDefault()} onClick={() => { setTopSearchFocused(false); void chooseLocation(item) }}><span className="location-icon"><Icon name="location" size={15} /></span><span><strong>{item.name}</strong><small>{item.city} · {item.type}</small></span><Icon name="arrow" size={15} /></button>) : <span className="top-search-empty">No matching available locations</span>}</div>}</form>
      <div className="top-actions"><button className="language-pill" type="button" aria-label="Current language">🇬🇧 UK <span>⌄</span></button><span className="mode-pill"><i /> Live network</span><button className="header-cta" type="button" onClick={() => document.getElementById('booking')?.scrollIntoView({ behavior: 'smooth' })}>Reserve a bay</button><button className="icon-button mobile-menu" aria-label="Open menu"><Icon name="menu" /></button></div>
    </header>

    <main>
      <section className="hero page-width" id="locations">
        <div className="hero-copy"><h1>Find your spot.<br /><em>Keep moving.</em></h1><p>Reserve a bay in seconds, get real-time arrival updates, and leave without the parking lot guesswork.</p><div className="hero-actions"><button className="primary-button" onClick={() => document.getElementById('booking')?.scrollIntoView({ behavior: 'smooth' })}>Find a parking bay <Icon name="arrow" size={17} /></button><span className="trust-note"><span className="avatar-stack"><i /><i /><i /></span> Built for better arrivals</span></div></div>
        <div className="hero-visual"><div className="hero-carousel">{carouselCards.map((card, index) => <div className="hero-slide" key={`${card.location?.id ?? 'slide'}-${index}`}><img src={card.image} alt={card.location ? `${card.location.name} parking` : 'ParkSense parking locations'} /></div>)}</div></div>
      </section>


      <section className={`booking-section page-width step-${step}`} id="booking">
        <div className="dashboard-layout">
          <aside className="dashboard-sidebar" aria-label="Parking navigation">
            <button className="dashboard-brand" onClick={() => { setStep('find'); window.scrollTo({ top: 0, behavior: 'smooth' }) }}><span className="dashboard-brand-mark">P</span><strong>ParkSense</strong></button>
            <nav className="dashboard-nav">
              <button className={step === 'find' ? 'active' : ''} onClick={() => setStep('find')}><Icon name="search" size={18} /> Find a spot</button>
              <button className={step === 'reserve' ? 'active' : ''} onClick={() => progressIndex >= 1 && setStep('reserve')}><Icon name="ticket" size={18} /> Reserve</button>
              <button className={step === 'park' || step === 'pay' || step === 'complete' ? 'active' : ''} onClick={() => progressIndex >= 2 && setStep('park')}><Icon name="car" size={18} /> Park &amp; go</button>
            </nav>
            <div className="dashboard-customer"><span className="customer-avatar"><Icon name="user" size={17} /></span><span><strong>Reagan Obadha</strong><small>Customer</small></span><Icon name="arrow" size={14} /></div>
          </aside>

          <div className="dashboard-content">
        <div className="section-heading"><div><span className="eyebrow">{step === 'find' ? 'Find a spot' : step === 'reserve' ? 'Reserve your spot' : step === 'park' ? 'Your parking session' : step === 'pay' ? 'Parking payment' : 'Session complete'}</span><h2>{step === 'find' ? 'Where are you parking today?' : step === 'reserve' ? 'Choose your bay' : step === 'park' ? 'Your parking session' : step === 'pay' ? 'Ready when you are' : 'You are all set'}</h2><p className="dashboard-heading-copy">{step === 'find' ? 'Search by location, city, or type to find the best parking spot near you.' : step === 'reserve' ? 'Select a parking bay, set your time and we will hold it for you.' : step === 'park' ? 'Your bay is reserved. Drive in and we will handle the rest.' : step === 'pay' ? 'Review your parking charge and complete payment securely.' : 'Your parking session is complete.'}</p>{step === 'find' && <form className="dashboard-search" onSubmit={submitSearch}><Icon name="search" size={16} /><input value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder="Search by location, city, or type" aria-label="Search by location, city, or type" /><button type="submit" aria-label="Search"><Icon name="search" size={15} /></button></form>}</div><span className="step-counter">Step {Math.min(progressIndex + 1, 4)} <span>/ 04</span></span></div>
        <div className="flow-steps">{steps.map((item, index) => <button key={item.id} className={`flow-step ${index <= progressIndex ? 'active' : ''} ${step === item.id ? 'current' : ''}`} onClick={() => index <= progressIndex && setStep(item.id)}><span>{index < progressIndex ? <Icon name="check" size={15} /> : item.short}</span>{item.label}</button>)}</div>

        <div className="workspace-grid">
          <section className="workspace-card primary-workspace">
            <div className="workspace-header"><div><span className="mini-label">{step === 'find' ? 'Start here' : locationCopy}</span><h3>{step === 'find' ? 'Where are you parking today?' : step === 'reserve' ? 'Choose your bay' : step === 'park' ? 'Your parking session' : step === 'pay' ? 'Ready when you are' : 'You are all set'}</h3></div>{ticket && <span className={`session-chip ${ticket.status}`}><span className="session-chip-mark"><Icon name={ticket.status === 'paid' ? 'check' : ticket.status === 'parked' ? 'car' : ticket.status === 'exited' ? 'wallet' : 'clock'} size={12} /></span>{statusLabel(ticket.status)}</span>}</div>

            {loading && <div className="loading-state"><span className="spinner" /> Loading locations...</div>}
            {!loading && step === 'find' && <form className="location-search" onSubmit={submitSearch}><Icon name="search" size={17} /><input value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder="Search by location, city, or type" aria-label="Filter parking locations" /><span>{filteredLocations.length} result{filteredLocations.length === 1 ? '' : 's'}</span></form>}
            {!loading && step === 'find' && filteredLocations.length > 0 && <div className="location-grid">{filteredLocations.map((item) => <button key={item.id} className={`location-card ${selectedLocation === item.id ? 'selected' : ''}`} onClick={() => { clearActiveTicketId(); setSelectedLocation(item.id); setTicket(null); setStep('find') }}><span className="location-icon"><Icon name="location" size={18} /></span><span><strong>{item.name}</strong><small>{item.city} · {item.type}</small></span><span className="location-arrow"><Icon name="arrow" size={16} /></span></button>)}</div>}
            {!loading && step === 'find' && filteredLocations.length === 0 && <div className="location-empty"><Icon name="search" size={20} /><strong>No exact match needed.</strong><span>Try a shorter name or nearby city.</span></div>}
            {!loading && step === 'find' && <div className="selection-footer"><div><strong>{location?.name}</strong><span>{availableCount} of {totalBays} bays currently available · {location?.free_minutes} min free</span></div><button className="primary-button" onClick={createTicket}>Get a ticket <Icon name="arrow" size={17} /></button></div>}

            {step === 'reserve' && <><div className="ticket-banner"><span className="ticket-icon"><Icon name="ticket" size={22} /></span><span><small>Your private parking ticket</small><strong>{ticket?.ticket_no}</strong></span><span className="ticket-hint">Keep this number handy</span></div><div className="bay-grid">{bays.map((bay) => <button key={bay.bay_id} className={`bay-card ${bay.status}`} disabled={bay.status !== 'free'} onClick={() => void reserveBay(bay)}><span className="bay-number">{bay.label}</span><span className="bay-state">{bay.status === 'free' ? 'Available' : bay.status === 'occupied' ? 'Occupied' : 'Reserved'}</span>{bay.status === 'free' && <span className="bay-cta"><Icon name="arrow" size={15} /></span>}</button>)}</div><div className="helper-row"><span><Icon name="clock" size={16} /> Reservation holds for {location?.reserve_timeout_minutes} minutes</span><button className="text-button" onClick={() => void refresh()}><Icon name="refresh" size={14} /> Refresh availability</button></div></>}

            {step === 'park' && <div className="session-panel"><div className="session-hero"><div className="parked-orbit"><span><Icon name="clock" size={34} /></span></div><div><span className="mini-label">Waiting for your arrival</span><h4>{activeBay ? `Bay ${activeBay.label}` : 'Your reserved bay'}</h4><p>Drive to your reserved bay. Live sensor updates will appear here when ticket status is available.</p></div></div><div className="metric-row"><div><small>Location</small><strong>{location?.name}</strong></div><div><small>Reserved for</small><strong>{formatCountdown(activeBay?.reserved_until ?? ticket?.reserved_until ?? null, now)}</strong></div><div><small>Ticket</small><strong>{ticket?.ticket_no}</strong></div></div></div>}

            {step === 'pay' && <div className="payment-panel"><div className="payment-icon"><Icon name="wallet" size={27} /></div><span className="mini-label">Parking charge</span><h4>KES {(amount ?? ticket?.amount_kes ?? 0).toLocaleString()}</h4><p>{payState === 'waiting' ? 'We sent an M-Pesa prompt to your phone. Enter your PIN to finish. This page updates on its own.' : 'Enter the Safaricom number to charge. You will get an M-Pesa prompt to approve.'}</p>{payState !== 'waiting' && <div className="payment-actions"><input className="phone-input" type="tel" inputMode="tel" autoComplete="tel" placeholder="0712 345 678" aria-label="M-Pesa phone number" value={phone} onChange={(event) => setPhone(event.target.value)} /><button className="primary-button" disabled={payState === 'sending' || phone.replace(/\D/g, '').length < 9} onClick={() => void payNow()}>{payState === 'sending' ? 'Sending prompt…' : 'Pay with M-Pesa'} <Icon name="arrow" size={16} /></button></div>}{payState === 'waiting' && <div className="payment-actions"><span className="mini-label">Waiting for confirmation…</span></div>}</div>}

            {step === 'complete' && <div className="complete-panel"><div className="success-orbit"><Icon name="check" size={30} className="draw-check" /></div><span className="mini-label">{amount === 0 ? 'No payment required' : 'Payment confirmed'}</span><h4>{amount === 0 ? 'Exit confirmed.' : 'Safe travels.'}</h4><p>{amount === 0 ? 'Your due amount was KES 0, so your parking exit was completed automatically.' : 'Your parking session is complete. Here is your receipt summary.'}</p><div className="receipt-summary"><div><span>Ticket</span><strong>{ticket?.ticket_no}</strong></div><div><span>Location</span><strong>{location?.name}</strong></div><div><span>{amount === 0 ? 'Amount due' : 'Amount paid'}</span><strong>KES {(amount ?? ticket?.amount_kes ?? 0).toLocaleString()}</strong></div></div><button className="secondary-button" onClick={() => void reset()}>Start another session <Icon name="arrow" size={16} /></button></div>}
          </section>

          <aside className="summary-column"><div className="summary-card"><div className="summary-top"><span className="mini-label">Session overview</span><span className="live-badge"><i /> Live</span></div><div className="summary-location"><span className="summary-location-image"><img src={locationImage(location?.name ?? '')} alt="" /></span><div><strong>{location?.name ?? 'Choose a location'}</strong><span>{location?.city ?? 'Your destination'}</span></div></div><div className="summary-divider" /><div className="summary-line"><span>Availability</span><strong>{availableCount} <small>free bays</small></strong></div><div className="summary-line"><span>Free parking</span><strong>{location?.free_minutes ?? '--'} <small>minutes</small></strong></div><div className="summary-line"><span>Hourly rate</span><strong>KES {location?.rate_per_hour_kes ?? '--'}</strong></div>{ticket && <><div className="summary-divider" /><div className="summary-line"><span>Ticket</span><strong>{ticket.ticket_no}</strong></div><div className="summary-line"><span>Status</span><strong className="violet-text">{statusLabel(ticket.status)}</strong></div></>}</div></aside>
        </div>
          </div>
        </div>
        {notice && <div key={notice.text} className={`notice ${notice.tone}`} role="status"><span>{notice.tone === 'success' ? <Icon name="check" size={16} className="alert-check" /> : notice.tone === 'error' ? <b className="alert-error-mark">!</b> : <Icon name="spark" size={16} />}</span>{notice.text}<button onClick={() => setNotice(null)} aria-label="Dismiss">×</button></div>}
      </section>

      <section className="how-section page-width" id="how-it-works"><div className="section-heading centered"><span className="eyebrow">How it works</span><h2>From arrival to exit,<br /><em>we have you covered.</em></h2></div><div className="feature-grid"><article><span className="feature-number">01</span><span className="feature-icon"><Icon name="location" size={22} /></span><h3>Pick your place</h3><p>See live availability at the locations you already know and love.</p></article><article><span className="feature-number">02</span><span className="feature-icon"><Icon name="ticket" size={22} /></span><h3>Reserve in a tap</h3><p>Lock in your bay and get there without circling the block.</p></article><article><span className="feature-number">03</span><span className="feature-icon"><Icon name="spark" size={22} /></span><h3>Park and go</h3><p>Sensor updates handle the details while you get on with your day.</p></article></div></section>
    </main>
    <footer className="footer page-width" id="help"><div className="brand"><img className="brand-logo" src="/images/parksense-logo.png" alt="ParkSense" /></div><p>Smarter parking for better days.</p><span>© 2026 ParkSense</span></footer>
  </div>
}

export { App }
