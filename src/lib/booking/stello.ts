import type { VerifyTicket } from './types.ts';
import { BookingError } from './errors.ts';

// Stable Stello ticket-type IDs for Ski & Magi 2027. New eligible types must be added deliberately.
const ROOM_TICKET_TYPES = new Set(['n9761r4c01twzky00cmgj6xzyh8j02xf','n97d8jstmjgtcygme808jrb90d8j00w7']);
const BUS_TICKET_TYPE = 'n9741vgjef1cyk2w795hpk9nks8j05c8';

// The event-scoped endpoint accepts either a ticket ID or its seven-character code.
// It does not identify the ticket holder; it only establishes ticket validity.
export const verifyStelloTicket: VerifyTicket = async (reference, { eventId, env }) => {
  const key = env.STELLO_API_KEY;
  if (typeof key !== 'string' || !key.trim()) throw new BookingError('stello_not_configured', 503);
  let response: Response;
  try {
    response = await fetch(`https://api.stello.no/v1/events/${encodeURIComponent(eventId)}/tickets/${encodeURIComponent(reference)}`, {
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new BookingError('stello_unavailable', 503);
  }
  if (response.status === 404) return null;
  if (response.status === 409) return null;
  if (response.status === 429) {
    const wait = Number(response.headers.get('Retry-After'));
    throw new BookingError('stello_busy', 429, Number.isInteger(wait) && wait > 0 ? wait : 10);
  }
  if (!response.ok) throw new BookingError('stello_unavailable', 503);
  let body: unknown;
  try { body = await response.json(); } catch { throw new BookingError('stello_unavailable', 503); }
  if (!body || typeof body !== 'object' || !('data' in body) || !body.data || typeof body.data !== 'object') throw new BookingError('stello_unavailable', 503);
  const ticket = body.data as Record<string, unknown>;
  if (typeof ticket.id !== 'string' || !ticket.id.trim() || typeof ticket.valid !== 'boolean' || ticket.object !== 'ticket') throw new BookingError('stello_unavailable', 503);
  if (!ticket.valid) return { ticketId: ticket.id, eventId, valid: false };
  const type = ticket.ticket_type;
  if (!type || typeof type !== 'object' || !('id' in type) || typeof type.id !== 'string' || !type.id.trim()) throw new BookingError('stello_unavailable', 503);
  if (type.id === BUS_TICKET_TYPE) throw new BookingError('bus_ticket', 422);
  if (!ROOM_TICKET_TYPES.has(type.id)) throw new BookingError('wrong_ticket_type', 422);
  return { ticketId: ticket.id, eventId, valid: true };
};
