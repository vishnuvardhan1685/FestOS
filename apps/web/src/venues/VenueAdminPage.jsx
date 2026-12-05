import { useEffect, useState } from 'react';
import { apiRequest } from '../auth/api.js';
import '../auth/auth.css';

function useApiData(path) {
  const [data, setData] = useState([]); const [error, setError] = useState(''); const [reload, setReload] = useState(0);
  useEffect(() => { let active = true; apiRequest(path).then((value) => { if (active) { setData(value); setError(''); } }).catch((reason) => { if (active) setError(reason.message); }); return () => { active = false; }; }, [path, reload]);
  return { data, error, refresh: () => setReload((value) => value + 1) };
}

function Field({ label, name, type = 'text', required = true, options = [], defaultValue }) {
  return <label className="auth-field"><span>{label}</span>{options.length ? <select name={name} required={required} defaultValue={defaultValue}>{options.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}</select> : <input name={name} type={type} required={required} defaultValue={defaultValue} />}</label>;
}

export default function VenueAdminPage() {
  const { data: types } = useApiData('/venue-types');
  const { data: layouts, error: layoutError, refresh: refreshLayouts } = useApiData('/venue-layouts');
  const { data: venues, error: venueError, refresh: refreshVenues } = useApiData('/venues');
  const { data: schedule, error: scheduleError, refresh: refreshSchedule } = useApiData('/venues/schedule');
  const [message, setMessage] = useState('');
  const notifyError = (error) => setMessage(error.message);

  async function createLayout(event) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    const rowCount = form.get('rows'); const columnCount = form.get('columns');
    try {
      await apiRequest('/venue-layouts', { method: 'POST', body: { venueTypeId: form.get('venueTypeId'), name: form.get('name'), capacity: Number(form.get('capacity')), rows: rowCount ? Number(rowCount) : null, columns: columnCount ? Number(columnCount) : null } });
      setMessage('Layout created.'); event.currentTarget.reset(); refreshLayouts();
    } catch (error) { notifyError(error); }
  }

  async function createVenue(event) {
    event.preventDefault(); const form = new FormData(event.currentTarget); const layoutId = form.get('layoutId') || null;
    const selectedLayout = layouts.find((layout) => layout.id === layoutId);
    try {
      await apiRequest('/venues', { method: 'POST', body: { venueTypeId: form.get('venueTypeId'), layoutId, name: form.get('name'), building: form.get('building'), capacity: Number(form.get('capacity') || selectedLayout?.capacity), isActive: true } });
      setMessage('Venue created.'); event.currentTarget.reset(); refreshVenues();
    } catch (error) { notifyError(error); }
  }

  async function editVenue(venue) {
    const name = globalThis.prompt('Room name', venue.name); if (!name) return;
    const building = globalThis.prompt('Building or location', venue.building); if (!building) return;
    try { await apiRequest(`/venues/${venue.id}`, { method: 'PATCH', body: { venueTypeId: venue.venueTypeId, layoutId: venue.layoutId, name, building, capacity: venue.capacity, isActive: venue.isActive } }); setMessage('Venue updated.'); refreshVenues(); }
    catch (error) { notifyError(error); }
  }

  async function toggleVenue(venue) {
    try { await apiRequest(`/venues/${venue.id}`, { method: 'PATCH', body: { venueTypeId: venue.venueTypeId, layoutId: venue.layoutId, name: venue.name, building: venue.building, capacity: venue.capacity, isActive: !venue.isActive } }); setMessage('Venue status updated.'); refreshVenues(); }
    catch (error) { notifyError(error); }
  }

  async function addMaintenance(event, venueId) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    try { await apiRequest(`/venues/${venueId}/maintenance-blocks`, { method: 'POST', body: { startAt: new Date(form.get('startAt')).toISOString(), endAt: new Date(form.get('endAt')).toISOString(), description: form.get('description') || null } }); setMessage('Maintenance block added.'); event.currentTarget.reset(); refreshSchedule(); }
    catch (error) { notifyError(error); }
  }

  async function cancelMaintenance(id) {
    try { await apiRequest(`/maintenance-blocks/${id}/cancel`, { method: 'POST', body: {} }); setMessage('Maintenance block cancelled.'); refreshSchedule(); }
    catch (error) { notifyError(error); }
  }

  const layoutOptions = [{ value: '', label: 'Capacity only / no seat map' }, ...layouts.map((layout) => ({ value: layout.id, label: `${layout.name} (${layout.capacity})` }))];
  return <main className="auth-page"><section className="auth-card auth-card-wide">
    <p className="eyebrow">FESTOS ADMIN</p><h1>Venue inventory</h1><p className="auth-description">Manage shared physical rooms, reusable seat layouts, maintenance blocks and confirmed reservations.</p>
    {message && <p className="auth-notice" role="status">{message}</p>}{(layoutError || venueError || scheduleError) && <p className="auth-notice error" role="alert">{layoutError || venueError || scheduleError}</p>}
    <h2>Reusable layouts</h2>
    {layouts.map((layout) => <article className="mail-preview" key={layout.id}><h3>{layout.name}</h3><p>{layout.venueType.name} · {layout.capacity} places · used by {layout._count.venues} venues</p>{layout.rows && <div className="layout-preview" style={{ gridTemplateColumns: `repeat(${layout.columns}, minmax(18px, 1fr))` }}>{layout.seats.map((seat) => <span key={seat.id}>{seat.label}</span>)}</div>}</article>)}
    <form className="auth-form" onSubmit={createLayout}><h3>Create a layout</h3><Field label="Venue type" name="venueTypeId" options={[{ value: '', label: 'Choose a type' }, ...types.map((type) => ({ value: type.id, label: type.name }))]} /><Field label="Layout name" name="name"/><Field label="Capacity" name="capacity" type="number"/><Field label="Rows (leave blank for capacity-only)" name="rows" type="number" required={false}/><Field label="Columns" name="columns" type="number" required={false}/><button className="primary-button form-button">Create layout ↗</button></form>
    <h2>Physical venues</h2>
    {venues.map((venue) => <article className="mail-preview" key={venue.id}><h3>{venue.name} · {venue.building}</h3><p>{venue.venueType.name} · capacity {venue.capacity} · {venue.layout?.name ?? 'Capacity only'} · {venue.isActive ? 'Active' : 'Inactive'}</p><div className="form-actions"><button className="text-link" onClick={() => editVenue(venue)}>Edit metadata</button><button className="text-link" onClick={() => toggleVenue(venue)}>{venue.isActive ? 'Deactivate' : 'Activate'}</button></div><form className="auth-form" onSubmit={(event) => addMaintenance(event, venue.id)}><h4>Block for maintenance</h4><Field label="Starts" name="startAt" type="datetime-local"/><Field label="Ends" name="endAt" type="datetime-local"/><Field label="Reason" name="description" required={false}/><button className="primary-button form-button">Add maintenance block</button></form></article>)}
    <form className="auth-form" onSubmit={createVenue}><h3>Add physical venue</h3><Field label="Venue type" name="venueTypeId" options={[{ value: '', label: 'Choose a type' }, ...types.map((type) => ({ value: type.id, label: type.name }))]} /><Field label="Layout" name="layoutId" required={false} options={layoutOptions}/><Field label="Room name or number" name="name"/><Field label="Building or location" name="building"/><Field label="Capacity (leave blank to use selected layout capacity)" name="capacity" type="number" required={false}/><button className="primary-button form-button">Create venue ↗</button></form>
    <h2>Reservation schedule</h2><div className="venue-schedule"><table><thead><tr><th>Venue</th><th>Purpose</th><th>Event / reason</th><th>Starts</th><th>Ends</th><th>Status</th><th /></tr></thead><tbody>{schedule.map((reservation) => <tr key={reservation.id}><td>{reservation.venue.name} · {reservation.venue.building}</td><td>{reservation.purpose}</td><td>{reservation.event?.name ?? reservation.description ?? 'Maintenance'}</td><td>{new Date(reservation.startAt).toLocaleString()}</td><td>{new Date(reservation.endAt).toLocaleString()}</td><td>{reservation.status}</td><td>{reservation.purpose === 'MAINTENANCE' && reservation.status === 'CONFIRMED' && <button className="text-link" onClick={() => cancelMaintenance(reservation.id)}>Cancel block</button>}</td></tr>)}</tbody></table>{!schedule.length && <p className="field-hint">No reservations or maintenance blocks in the next 90 days.</p>}</div>
  </section></main>;
}
