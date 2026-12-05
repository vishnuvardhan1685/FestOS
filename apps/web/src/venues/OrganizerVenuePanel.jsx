import { useEffect, useState } from 'react';
import { apiRequest } from '../auth/api.js';

function useApiData(path) {
  const [data, setData] = useState([]); const [error, setError] = useState(''); const [reload, setReload] = useState(0);
  useEffect(() => { let active = true; apiRequest(path).then((value) => { if (active) { setData(value); setError(''); } }).catch((reason) => { if (active) setError(reason.message); }); return () => { active = false; }; }, [path, reload]);
  return { data, error, refresh: () => setReload((value) => value + 1) };
}

export default function OrganizerVenuePanel({ event, onChange }) {
  if (!event.activeApprovedProposal || event.status === 'CANCELLED') return null;
  return <VenueControls event={event} onChange={onChange}/>;
}

function VenueControls({ event, onChange }) {
  const availablePath = `/events/${event.id}/available-venues`;
  const { data: available, error, refresh: refreshAvailable } = useApiData(availablePath);
  const { data: reservations, error: reservationError, refresh: refreshReservations } = useApiData(`/events/${event.id}/venue-reservations`);
  const [selected, setSelected] = useState([]); const [message, setMessage] = useState(''); const [revisionId, setRevisionId] = useState(''); const [busy, setBusy] = useState(false);
  const current = reservations.venueReservations ?? [];
  const approvedRevisions = (event.proposals ?? []).filter((proposal) => proposal.status === 'APPROVED' && proposal.id !== event.activeApprovedProposalId);

  async function reserve() {
    setBusy(true); setMessage('');
    try { await apiRequest(`/events/${event.id}/venue-reservations`, { method: 'POST', body: { venueIds: selected } }); setMessage('Venue allocation confirmed.'); setSelected([]); refreshAvailable(); refreshReservations(); onChange(); }
    catch (reason) { setMessage(reason.message); refreshAvailable(); }
    finally { setBusy(false); }
  }
  async function release(id) {
    try { await apiRequest(`/events/${event.id}/venue-reservations/${id}`, { method: 'DELETE' }); setMessage('Venue released.'); refreshAvailable(); refreshReservations(); onChange(); }
    catch (reason) { setMessage(reason.message); }
  }
  async function applyRevision() {
    if (!revisionId) return;
    try { await apiRequest(`/events/${event.id}/apply-revision`, { method: 'POST', body: { proposalId: revisionId } }); setMessage('Approved revision applied with its venue schedule.'); refreshAvailable(); refreshReservations(); setRevisionId(''); onChange(); }
    catch (reason) { setMessage(reason.message); }
  }
  async function publish() {
    try { await apiRequest(`/events/${event.id}/publish`, { method: 'POST', body: {} }); setMessage('Event published.'); onChange(); }
    catch (reason) { setMessage(reason.message); }
  }
  async function cancelEvent() {
    if (!globalThis.confirm('Cancel this event and release all its venues?')) return;
    try { await apiRequest(`/events/${event.id}/cancel`, { method: 'POST', body: {} }); setMessage('Event cancelled and venue reservations released.'); onChange(); }
    catch (reason) { setMessage(reason.message); }
  }

  return <section className="venue-controls"><h3>{event.status === 'PUBLISHED' ? 'Allocated venues' : 'Venue allocation'}</h3>
    {(error || reservationError) && <p className="auth-notice error" role="alert">{error || reservationError}</p>}{message && <p className="auth-notice" role="status">{message}</p>}
    {event.activeApprovedProposal.venueRequirements?.map((requirement) => <p key={requirement.venueTypeId}>Approved request: {requirement.venueType.name} · up to {requirement.maxQuantity}</p>)}
    <ul className="venue-allocation-list">{current.filter((reservation) => reservation.status === 'CONFIRMED').map((reservation) => <li key={reservation.id}><span><strong>{reservation.venue.name}</strong> · {reservation.venue.building} · {reservation.venue.venueType.name} · capacity {reservation.venue.capacity}</span>{event.status !== 'PUBLISHED' && <button className="text-link" onClick={() => release(reservation.id)}>Release</button>}</li>)}</ul>
    {available.requirements?.map((requirement) => <div className="venue-choice-group" key={requirement.venueTypeId}><h4>{requirement.venueType.name} · {requirement.remainingQuantity} additional room(s) allowed</h4>{requirement.available.map((venue) => <label className="venue-choice" key={venue.id}><input type="checkbox" checked={selected.includes(venue.id)} onChange={(input) => setSelected((currentSelection) => input.target.checked ? [...currentSelection, venue.id] : currentSelection.filter((id) => id !== venue.id))}/><span>{venue.name} · {venue.building} · capacity {venue.capacity}{venue.layout ? ` · ${venue.layout.name}` : ' · capacity only'}</span></label>)}{!requirement.available.length && <p className="field-hint">No additional matching venues are available for the full event interval.</p>}</div>)}
    {selected.length > 0 && <button className="primary-button form-button" disabled={busy} onClick={reserve}>{busy ? 'Reserving…' : `Confirm ${selected.length} venue(s)`}</button>}
    {approvedRevisions.length > 0 && <div className="form-actions"><select aria-label="Approved revision" value={revisionId} onChange={(input) => setRevisionId(input.target.value)}><option value="">Select approved revision</option>{approvedRevisions.map((proposal) => <option key={proposal.id} value={proposal.id}>Revision {proposal.version}</option>)}</select><button className="primary-button" disabled={!revisionId} onClick={applyRevision}>Apply revision</button></div>}
    {event.status === 'APPROVED' && <button className="primary-button form-button" onClick={publish}>Publish event</button>}{event.status !== 'CANCELLED' && <button className="text-link" onClick={cancelEvent}>Cancel event</button>}
  </section>;
}
