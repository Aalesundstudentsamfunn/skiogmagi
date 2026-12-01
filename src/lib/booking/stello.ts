import type { VerifyTicket } from './types.ts';
import { BookingError } from './errors.ts';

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
  return { ticketId: ticket.id, eventId, valid: ticket.valid };
};
