import type { OpeningStatus } from '../lib/booking/types.ts';
import { api } from './booking-api.ts';

// The server decides when booking opens, and the ticket step stays hidden until it reports that booking is open.
export function watchOpening(first: Promise<OpeningStatus>) {
  const element = (id: string) => document.getElementById(id) as HTMLElement;
  const ticketStep = element('ticket-step');
  const waiting = element('booking-waiting');
  const loading = element('booking-loading');
  const notice = element('booking-closed');
  const preparing = element('booking-preparing');
  const message = element('booking-closed-message');
  let poll: number | undefined;
  let opened = false;
  // Replace the loading text under the snowflake: an error message if given, otherwise "preparing the rooms".
  const showNotice = (error = '') => {
    loading.hidden = true; notice.hidden = false;
    preparing.hidden = Boolean(error); message.hidden = !error;
    // Only write on change, so screen readers do not repeat it.
    if (message.textContent !== error) message.textContent = error;
  };
  const checkIn = (milliseconds: number) => {
    window.clearTimeout(poll);
    poll = window.setTimeout(() => void check(api('status')), milliseconds);
  };
  async function check(request: Promise<OpeningStatus>) {
    try {
      const status = await request;
      if (opened) return;
      if (status.enabled) {
        opened = true; window.clearTimeout(poll);
        // Fade the snowflake out, then the ticket step fades in where it was.
        waiting.classList.add('booking-leaving');
        window.setTimeout(() => { waiting.hidden = true; ticketStep.hidden = false; }, 150);
        return;
      }
      showNotice();
      // Check again at the opening time if there is one, and at least once a minute in case it changes.
      const remaining = status.opensAt ? Date.parse(status.opensAt) - status.serverTime : Infinity;
      checkIn(Math.min(Math.max(remaining, 500), 60000));
    } catch {
      if (opened) return;
      showNotice('Kunne ikke sjekke om rombookingen er åpen. Prøver igjen …');
      checkIn(5000);
    }
  }
  // Timers can lag in background tabs and on sleeping devices.
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !opened) void check(api('status')); });
  void check(first);
}
