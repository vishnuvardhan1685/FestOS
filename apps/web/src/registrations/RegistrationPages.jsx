import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { apiRequest } from '../auth/api.js';
import { useAuth } from '../auth/AuthContext.jsx';

const localKey = (eventId) => `festos:registration:${eventId}`;
const makeKey = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const prettyTime = (value) => new Date(value).toLocaleString();

function Notice({ children, error = false }) { return children ? <p className={`auth-notice${error ? ' error' : ''}`} role={error ? 'alert' : 'status'}>{children}</p> : null; }

export function EventDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const [event, setEvent] = useState(null); const [inventory, setInventory] = useState(null);
  const [roomId, setRoomId] = useState(''); const [seats, setSeats] = useState([]); const [selected, setSelected] = useState([]);
  const [teamSize, setTeamSize] = useState(1); const [hold, setHold] = useState(null); const [remaining, setRemaining] = useState(0);
  const [members, setMembers] = useState([]); const [teamName, setTeamName] = useState('');
  const [error, setError] = useState(''); const [message, setMessage] = useState(''); const [busy, setBusy] = useState(false); const [completed, setCompleted] = useState(false);

  async function refreshInventory() {
    const value = await apiRequest(`/events/${id}/rooms`); setInventory(value);
    setRoomId((previous) => value.rooms.some((room) => room.id === previous) ? previous : value.rooms[0]?.id ?? '');
  }
  useEffect(() => {
    let active = true;
    Promise.all([apiRequest('/events/published'), apiRequest(`/events/${id}/rooms`)]).then(async ([events, rooms]) => {
      if (!active) return;
      const found = events.find((item) => item.id === id); setEvent(found ?? null); setInventory(rooms); setRoomId(rooms.rooms[0]?.id ?? '');
      if (rooms.registrationType === 'TEAM' && rooms.minTeamSize > 1) setTeamSize(rooms.minTeamSize);
      if (user) {
        try {
          const saved = JSON.parse(globalThis.sessionStorage.getItem(localKey(id)) ?? 'null');
          if (saved?.registrationId) {
            const current = await apiRequest(`/registrations/${saved.registrationId}`);
            if (active && current.status === 'HELD') setHold({ registrationId: current.id, expiresAt: current.expiresAt, serverTime: current.serverTime, teamSize: current.teamSize, seats: current.seats ?? [] });
            else globalThis.sessionStorage.removeItem(localKey(id));
          }
        } catch { /* A stale local recovery record is harmless. */ }
      }
    }).catch((cause) => { if (active) setError(cause.message); });
    return () => { active = false; };
  }, [id, user]);

  useEffect(() => {
    if (!roomId || inventory?.bookingMode !== 'EXACT_SEAT') { setSeats([]); return undefined; }
    let active = true;
    apiRequest(`/events/${id}/rooms/${roomId}/seats`).then((data) => { if (active) setSeats(data.seats); }).catch((cause) => { if (active) setError(cause.message); });
    return () => { active = false; };
  }, [id, roomId, inventory?.bookingMode]);

  useEffect(() => {
    if (!hold) { setRemaining(0); return undefined; }
    const serverOffset = new Date(hold.serverTime).getTime() - Date.now();
    const tick = () => setRemaining(Math.max(0, Math.ceil((new Date(hold.expiresAt).getTime() - (Date.now() + serverOffset)) / 1000)));
    tick(); const timer = globalThis.setInterval(tick, 1000); return () => globalThis.clearInterval(timer);
  }, [hold]);

  useEffect(() => {
    if (!hold || remaining > 0) return undefined;
    setMessage('This hold has expired. Refresh inventory to choose again.'); setHold(null); globalThis.sessionStorage.removeItem(localKey(id)); refreshInventory().catch(() => {});
    return undefined;
  }, [hold, remaining]);

  useEffect(() => {
    const timer = globalThis.setInterval(() => { if (!hold) refreshInventory().catch(() => {}); }, 15000);
    return () => globalThis.clearInterval(timer);
  }, [id, hold]);

  const selectedRoom = inventory?.rooms.find((room) => room.id === roomId);
  const config = event?.activeApprovedProposal?.configuration;
  const toggleSeat = (seat) => setSelected((current) => current.includes(seat.id) ? current.filter((idValue) => idValue !== seat.id) : current.length < teamSize ? [...current, seat.id] : current);
  async function startHold() {
    if (!user) { setError('Sign in before reserving a place.'); return; }
    setBusy(true); setError(''); setMessage('');
    const requestBody = { roomId, teamSize, ...(inventory.bookingMode === 'EXACT_SEAT' ? { seatIds: selected } : {}) };
    let pending;
    try { pending = JSON.parse(globalThis.sessionStorage.getItem(localKey(id)) ?? 'null'); } catch { pending = null; }
    const requestKey = pending?.body && JSON.stringify(pending.body) === JSON.stringify(requestBody) ? pending.key : makeKey();
    globalThis.sessionStorage.setItem(localKey(id), JSON.stringify({ key: requestKey, body: requestBody }));
    try {
      const result = await apiRequest(`/events/${id}/registrations/hold`, { method: 'POST', body: requestBody, headers: { 'Idempotency-Key': requestKey } });
      setHold(result); globalThis.sessionStorage.setItem(localKey(id), JSON.stringify({ registrationId: result.registrationId })); setMembers(Array(Math.max(0, teamSize - 1)).fill('')); await refreshInventory();
    } catch (cause) { setError(cause.message); await refreshInventory().catch(() => {}); }
    finally { setBusy(false); }
  }
  async function confirm() {
    setBusy(true); setError('');
    try {
      const body = { teamName: teamName.trim() || undefined, memberEmails: members.map((value) => value.trim()) };
      const result = await apiRequest(`/registrations/${hold.registrationId}/confirm`, { method: 'POST', body, headers: { 'Idempotency-Key': makeKey() } });
      globalThis.sessionStorage.removeItem(localKey(id)); setHold(null); setCompleted(true); setMessage(`Registration confirmed for ${result.teamSize} participant${result.teamSize === 1 ? '' : 's'}.`); await refreshInventory();
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }
  async function cancelHold() {
    setBusy(true); setError('');
    try { await apiRequest(`/registrations/${hold.registrationId}/cancel`, { method: 'POST', body: {} }); globalThis.sessionStorage.removeItem(localKey(id)); setHold(null); setMessage('Your hold was cancelled and the places were released.'); await refreshInventory(); }
    catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }
  async function validateTeam() {
    setBusy(true); setError(''); setMessage('');
    try { const result = await apiRequest(`/registrations/${hold.registrationId}/validate-members`, { method: 'POST', body: { teamName: teamName.trim() || undefined, memberEmails: members.map((value) => value.trim()) } }); setMessage(`Team details are valid for ${result.teamSize} participant${result.teamSize === 1 ? '' : 's'}.`); }
    catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }

  if (!event && !error) return <main className="auth-page">Loading event…</main>;
  if (!event) return <main className="auth-page"><section className="auth-card"><h1>Event unavailable</h1><Notice error>{error || 'This event is no longer published.'}</Notice><Link to="/events">Back to events</Link></section></main>;
  const conflictCheck = async () => { try { const data = await apiRequest(`/events/${id}/check-conflicts`, { method: 'POST', body: {} }); setMessage(data.conflicts.length ? `Schedule warning: overlaps ${data.conflicts.map((item) => item.name).join(', ')}. You may still register.` : 'No confirmed event schedule conflicts found.'); } catch (cause) { setError(cause.message); } };

  return <main className="auth-page"><section className="auth-card auth-card-wide registration-page">
    <p className="eyebrow">{event.edition?.festival?.name} · {event.edition?.name}</p><h1>{config.name}</h1><p className="auth-description">{config.description}</p>
    <div className="profile-facts"><p><span>When</span><strong>{prettyTime(config.startAt)} – {prettyTime(config.endAt)}</strong></p><p><span>Registration</span><strong>{config.registrationType} · {config.eligibility.replaceAll('_', ' ')} · {inventory?.bookingMode === 'EXACT_SEAT' ? 'Choose seats' : 'Capacity booking'}</strong></p></div>
    <Notice error>{error}</Notice><Notice>{message}</Notice>
    {user?.role === 'STUDENT' && <button className="text-link" type="button" onClick={conflictCheck}>Check schedule conflicts</button>}
    {completed ? <div className="hold-panel registration-success"><h2>You're registered.</h2><p>{message}</p><Link className="primary-button" to="/my-registrations">View my registrations ↗</Link><button className="text-link" onClick={() => setCompleted(false)}>Back to event details</button></div> : !hold ? <div className="registration-controls">
      {!user ? <p> <Link to="/login">Sign in</Link> to reserve a place.</p> : <>
        <label className="auth-field"><span>Team size</span><select value={teamSize} onChange={(e) => { setTeamSize(Number(e.target.value)); setSelected([]); }} disabled={busy}>{(config.registrationType === 'INDIVIDUAL' || config.registrationType === 'BOTH' ? [1] : []).concat(config.registrationType === 'INDIVIDUAL' ? [] : Array.from({ length: config.maxTeamSize - config.minTeamSize + 1 }, (_, i) => config.minTeamSize + i)).map((size) => <option key={size} value={size}>{size} participant{size === 1 ? '' : 's'}</option>)}</select></label>
        <label className="auth-field"><span>Room</span><select value={roomId} onChange={(e) => { setRoomId(e.target.value); setSelected([]); }} disabled={busy}>{inventory?.rooms.map((room) => <option key={room.id} value={room.id}>{room.venue.name} · {room.availableCapacity} places available</option>)}</select></label>
        {inventory?.bookingMode === 'EXACT_SEAT' && <><p className="field-hint">Choose {teamSize} available seats in the same room. Seats do not need to be adjacent.</p><div className="seat-grid" aria-label="Room seats">{seats.map((seat) => <button type="button" key={seat.id} disabled={seat.status !== 'AVAILABLE' || busy} aria-pressed={selected.includes(seat.id)} className={`seat ${seat.status.toLowerCase()}${selected.includes(seat.id) ? ' selected' : ''}`} onClick={() => toggleSeat(seat)} title={`${seat.label} · ${seat.status.toLowerCase()}`}>{seat.label}</button>)}</div><p className="field-hint">Available · selected · held · booked</p></>}
        <button className="primary-button form-button" disabled={busy || !roomId || (inventory?.bookingMode === 'EXACT_SEAT' && selected.length !== teamSize)} onClick={startHold}>{busy ? 'Reserving…' : 'Hold my place for 5 minutes ↗'}</button>
      </>}
      {inventory?.rooms?.length === 0 && <p>No participant rooms are currently available.</p>}
    </div> : <div className="hold-panel"><h2>Your place is held</h2><p className="hold-timer" aria-live="polite">{Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')} remaining</p><p>{hold.seats?.length ? `Seats: ${hold.seats.map((seat) => seat.seatLabel ?? seat.label).join(', ')}` : `${hold.teamSize} places reserved in ${selectedRoom?.venue.name ?? 'your selected room'}`}</p>
      {hold.teamSize > 1 && <label className="auth-field"><span>Team name (optional)</span><input value={teamName} maxLength={160} onChange={(e) => setTeamName(e.target.value)} /></label>}
      {members.map((email, index) => <label className="auth-field" key={index}><span>Participant {index + 2} email</span><input type="email" value={email} onChange={(e) => setMembers((current) => current.map((value, i) => i === index ? e.target.value : value))} /></label>)}
      <div className="form-actions">{hold.teamSize > 1 && <button className="text-link" disabled={busy || remaining <= 0 || members.some((email) => !email.trim())} onClick={validateTeam}>Validate team</button>}<button className="primary-button" disabled={busy || remaining <= 0 || members.some((email) => !email.trim())} onClick={confirm}>Confirm registration ↗</button><button className="text-link" disabled={busy} onClick={cancelHold}>Cancel hold</button></div>
      <p className="field-hint">The leader is included automatically. Team members need existing active student accounts.</p>
    </div>}
    <p className="auth-footer"><Link to="/events">← All events</Link> · <Link to="/my-registrations">My registrations</Link></p>
  </section></main>;
}

export function MyRegistrationsPage() {
  const { user } = useAuth();
  const [items, setItems] = useState([]); const [error, setError] = useState(''); const [message, setMessage] = useState('');
  async function reload() { try { setItems(await apiRequest('/users/me/registrations')); } catch (cause) { setError(cause.message); } }
  useEffect(() => { reload(); }, []);
  async function cancel(id) { try { await apiRequest(`/registrations/${id}/cancel`, { method: 'POST', body: {} }); setMessage('Registration cancelled.'); await reload(); } catch (cause) { setError(cause.message); } }
  return <main className="auth-page"><section className="auth-card auth-card-wide"><p className="eyebrow">YOUR CAMPUS PLANS</p><h1>My registrations</h1><Notice error>{error}</Notice><Notice>{message}</Notice>{items.map((item) => <article className="mail-preview registration-record" key={item.id}><h2>{item.event.name}</h2><p>{item.status} · {item.teamSize} participant{item.teamSize === 1 ? '' : 's'}{item.teamName ? ` · ${item.teamName}` : ''}</p><p>{item.room.venueReservation.venue.name} · {item.seats.map((seat) => seat.seatLabel).join(', ') || 'capacity allocation'}</p>{item.members.filter((member) => member.isActive).map((member) => <p key={member.id}>{member.user.name} · {member.user.email}</p>)}{['HELD', 'CONFIRMED'].includes(item.status) && item.leaderId === user?.id && <button className="text-link" onClick={() => cancel(item.id)}>Cancel registration</button>}</article>)}{!items.length && <p className="field-hint">No registrations yet. <Link to="/events">Explore published events.</Link></p>}</section></main>;
}

export function OrganizerRegistrationPanel({ eventId }) {
  const [data, setData] = useState(null); const [error, setError] = useState('');
  useEffect(() => { apiRequest(`/events/${eventId}/registrations`).then(setData).catch((cause) => setError(cause.message)); }, [eventId]);
  return <section className="registration-organizer"><h3>Participant registrations</h3>{error && <Notice error>{error}</Notice>}{data && <><p>{data.counts.confirmed ?? 0} confirmed · {data.counts.held ?? 0} active holds</p>{data.rooms.map((room) => <p key={room.id}>{room.venue.name}: {room.confirmedCount} confirmed + {room.heldCount} held / {room.capacity}</p>)}{data.registrations.filter((registration) => registration.status === 'CONFIRMED').map((registration) => <article className="registration-team" key={registration.id}><strong>{registration.teamName || registration.leader.name} · {registration.status}</strong><span>{registration.room.venueReservation.venue.name} · {registration.seats.map((seat) => seat.seatLabel).join(', ') || `${registration.teamSize} capacity places`}</span>{registration.members.filter((member) => member.isActive).map((member) => <span key={member.id}>{member.user.name} · {member.user.email}</span>)}</article>)}</>}</section>;
}
