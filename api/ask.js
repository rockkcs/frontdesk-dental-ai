// POST /api/ask  { q, patient, region }  ->  { reply, status, ticket_id, source, label }
// The matcher always produces the answer. The AI, when a key works, only rewords it.
const { answer } = require('../lib/engine');
const store = require('../lib/store');
const ai = require('../lib/ai');
const { body, send } = require('../lib/http');

const LABEL = 'Answered from the clinic file';

module.exports = async (req, res) => {
  const b = body(req);
  const q = String(b.q || (req.query && req.query.q) || '').trim().slice(0, 1000);
  const patient = String(b.patient || (req.query && req.query.patient) || 'anonymous').slice(0, 80);
  const region = store.regionOf(b.region || (req.query && req.query.region));
  // Wake-up call from the chat page when it opens: get the server and database ready, answer nothing.
  if (b.warm) {
    try { await Promise.all([store.getClinic(region), patient !== 'anonymous' ? store.recentTickets(patient) : null]); } catch (e) { /* ignore */ }
    return send(res, 200, { ok: true, warm: true });
  }
  if (!q) return send(res, 400, { error: 'Please type a question.' });

  // Clinic data and this chat's recent tickets are fetched at the same time, to save a round trip.
  const [clinicRes, recentRes] = await Promise.allSettled([
    store.getClinic(region),
    patient !== 'anonymous' ? store.recentTickets(patient) : Promise.resolve([])
  ]);
  const clinic = clinicRes.status === 'fulfilled' ? clinicRes.value : require('../data/clinic-data.json');

  // What happened earlier in this chat (only for a real chat, never for the shared "anonymous" id).
  const ctx = {};
  // Today's date at the clinic (India +5:30, Dubai +4).
  const offset = Number((clinic.clinic && clinic.clinic.utc_offset_hours) != null ? clinic.clinic.utc_offset_hours : 5.5);
  const today = new Date(Date.now() + offset * 3600000).toISOString().slice(0, 10);
  if (patient !== 'anonymous') {
    try {
      if (recentRes.status !== 'fulfilled') throw recentRes.reason;
      const recent = recentRes.value;
      const ob = recent.find((t) => store.bookingActive(t, today) && Date.now() - new Date(t.created_at).getTime() < 30 * 86400000);
      if (ob) ctx.openBooking = { id: ob.id, requested_time: ob.requested_time && ob.requested_time !== 'not given' ? ob.requested_time : null, phone: ob.patient_phone || null, name: ob.patient_name || null, state: ob.booking_state || null, slots: ob.booking_slots || null };
      if (recent[0]) ctx.lastKind = recent[0].kind;
    } catch (e) { /* no context: answer as a fresh chat */ }
  }

  const r = answer(q, clinic, ctx);
  if (r.silent) return send(res, 200, { silent: true, reply: '', status: r.status, kind: r.kind, ticket_id: null, last_message_id: 0, source: 'file', label: null });
  let reply = r.text;
  let source = 'file';

  // Only plain fact answers go to the AI. Emergency, no-advice, refusal, booking and not-sure replies never do.
  if (r.kind === 'answer') {
    try {
      const better = await ai.reword(q, r.text, r.facts, r.lang);
      if (better) { reply = better; source = 'ai'; }
    } catch (e) { /* keep the matcher's answer */ }
  }

  let ticket = { ticket_id: null, last_message_id: 0 };
  let storeError = null;
  let status = r.status;
  try {
    // Name and phone number: keep them on the booking ticket. If the same number already has
    // another open booking (from any chat), close this one as a duplicate and point to that one.
    if (r.contact && r.contact.phone) {
      const own = r.ticket_ref || null;
      const other = await store.findOpenBookingByPhone(r.contact.phone, own, region, today);
      if (other) {
        const T = require('../lib/lang').T[r.lang] || require('../lib/lang').T.en;
        const done = other.booking_state === 'confirmed' && other.booking_slots && other.booking_slots.chosen;
        reply = done
          ? T.alreadyConfirmed({ id: other.id, label: other.booking_slots.label, time: other.booking_slots.chosen.time, clinic: (clinic.clinic && clinic.clinic.name) || 'the clinic', clinicPhone: (clinic.clinic && (clinic.clinic.phone || clinic.clinic.whatsapp)) || '' })
          : T.duplicateBooking(other.id);
        // The day and time move to the open ticket only if it has none yet. A name fills a missing name.
        const otherHasTime = other.requested_time && other.requested_time !== 'not given';
        const newTime = own ? (ctx.openBooking && ctx.openBooking.requested_time) : (r.requested_time !== 'not given' ? r.requested_time : null);
        if (r.contact.name && !other.patient_name) await store.updateTicket(other.id, { patient_name: r.contact.name });
        if (own) await store.updateTicket(own, { patient_name: r.contact.name || undefined, patient_phone: r.contact.phone, status: 'closed' });
        ticket = await store.addToTicket(other.id, patient, q, reply, !otherHasTime && newTime ? newTime : null);
        status = 'needs human';
        return send(res, 200, { reply, status, kind: 'duplicate_booking', lang: r.lang, requested_time: r.requested_time, ticket_id: other.id, last_message_id: ticket.last_message_id, source, label: LABEL, store_error: null });
      }
      if (own) await store.updateTicket(own, { patient_name: r.contact.name || undefined, patient_phone: r.contact.phone });
    } else if (r.contact && r.contact.name && r.ticket_ref) {
      await store.updateTicket(r.ticket_ref, { patient_name: r.contact.name });
    }
    // Booking slots: remember what was offered, picked and confirmed on the ticket.
    if (r.booking && r.ticket_ref) {
      await store.updateTicket(r.ticket_ref, { booking_state: r.booking.state, booking_slots: r.booking.slots, requested_time: r.requested_time || undefined });
    }
    if (r.ticket_ref) {
      ticket = await store.addToTicket(r.ticket_ref, patient, q, reply, r.kind === 'booking_update' && !r.booking ? r.requested_time : null);
    } else {
      ticket = await store.createTicket({ patient_id: patient, question: q, bot_reply: reply, status: r.status, kind: r.kind, requested_time: r.requested_time, lang: r.lang, source, patient_name: r.contact && r.contact.name, patient_phone: r.contact && r.contact.phone, region, booking_state: r.booking && r.booking.state, booking_slots: r.booking && r.booking.slots });
    }
  } catch (e) {
    storeError = e.message;
    console.error('createTicket failed:', e.message);
  }

  send(res, 200, {
    reply,
    status,
    kind: r.kind,
    lang: r.lang,
    requested_time: r.requested_time,
    ticket_id: ticket.ticket_id,
    last_message_id: ticket.last_message_id,
    source,
    label: source === 'file' ? LABEL : null,
    // the times on offer, so the chat page can show them as buttons to tap
    slots: r.booking && r.booking.state === 'slots_offered' && r.booking.slots ? r.booking.slots.slots.map((x) => x.time) : null,
    store_error: storeError
  });
};
