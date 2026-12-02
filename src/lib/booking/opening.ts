import type { BookingEnv, OpeningStatus } from './types.ts';

// Date, time and an explicit offset are all required: servers run on UTC, so a bare time would be ambiguous.
const timestamp = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(:\d{2})?(?:Z|([+-])(0\d|1[0-4]):([0-5]\d))$/;
const norwegianTime = new Intl.DateTimeFormat('nb-NO', { timeZone: 'Europe/Oslo', dateStyle: 'full', timeStyle: 'medium' });

export function parseOpensAt(value: string): number | null {
  const match = timestamp.exec(value);
  if (!match) return null;
  const [, minutes, seconds = ':00', sign, hours = '0', offsetMinutes = '0'] = match;
  const wallClock = `${minutes}${seconds}`;
  const asUtc = Date.parse(`${wallClock}Z`);
  // Reject dates that do not exist, such as 30 February, instead of rolling them over.
  if (Number.isNaN(asUtc) || new Date(asUtc).toISOString().slice(0, 19) !== wallClock) return null;
  const offset = (Number(hours) * 60 + Number(offsetMinutes)) * 60000;
  return sign === '-' ? asUtc + offset : asUtc - offset;
}

// Closed unless BOOKING_ENABLED is exactly "true" and any opening time has passed.
// A missing or misspelled switch, or an unreadable time, cannot accept bookings.
export function openingStatus(env: BookingEnv, now: number): OpeningStatus {
  const closed: OpeningStatus = { enabled: false, serverTime: now, opensAt: null, opensAtNorway: null, configError: null };
  if (env.BOOKING_ENABLED !== 'true') return closed;
  const value = String(env.BOOKING_OPENS_AT ?? '').trim();
  if (!value) return { ...closed, enabled: true };
  const opensAt = parseOpensAt(value);
  if (opensAt === null) return { ...closed, configError: 'invalid_opens_at' };
  return { ...closed, enabled: now >= opensAt, opensAt: new Date(opensAt).toISOString(), opensAtNorway: norwegianTime.format(opensAt) };
}
