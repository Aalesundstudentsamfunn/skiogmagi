import type { OpeningStatus } from '../lib/booking/types.ts';
import { api } from './booking-api.ts';

const pad = (value: number) => String(value).padStart(2, '0');
// Days, hours and minutes while a day or more remains, then hours, minutes and seconds.
export function remainingParts(milliseconds: number): Array<[value: string, unit: string]> {
  const total = Math.max(0, Math.ceil(milliseconds / 1000));
  const days = Math.floor(total / 86400);
  const hours = Math.floor(total / 3600) % 24;
  const minutes = Math.floor(total / 60) % 60;
  const hourPart: [string, string] = [pad(hours), hours === 1 ? 'time' : 'timer'];
  const minutePart: [string, string] = [pad(minutes), 'min'];
  return days
    ? [[pad(days), days === 1 ? 'dag' : 'dager'], hourPart, minutePart]
    : [hourPart, minutePart, [pad(total % 60), 'sek']];
}

// The server decides when booking opens. The countdown follows its clock, not the device's,
// and the ticket step stays hidden until the server reports that booking is open.
export function watchOpening(first: Promise<OpeningStatus>) {
  const element = (id: string) => document.getElementById(id) as HTMLElement;
  const ticketStep = element('ticket-step');
  const waiting = element('booking-waiting');
  const loading = element('booking-loading');
  const notice = element('booking-closed');
  const message = element('booking-closed-message');
  const countdown = element('booking-countdown');
  let poll: number | undefined;
  let ticker: number | undefined;
  let deadline = 0;
  let opened = false;
  const say = (text: string) => { if (message.textContent?.trim() !== text) message.textContent = text; };
  const render = () => remainingParts(deadline - performance.now()).forEach(([value, unit], index) => {
    const [number, label] = countdown.children[index].children;
    number.textContent = value; label.textContent = unit;
  });
  const stop = () => { window.clearInterval(ticker); ticker = undefined; countdown.hidden = true; };
  // Replace the loading text under the snowflake.
  const showNotice = () => { loading.hidden = true; notice.hidden = false; };
  const checkIn = (milliseconds: number) => {
    window.clearTimeout(poll);
    poll = window.setTimeout(() => void check(api('status')), milliseconds);
  };
  async function check(request: Promise<OpeningStatus>) {
    try {
      const status = await request;
      if (opened) return;
      if (status.enabled) {
        opened = true; window.clearTimeout(poll); window.clearInterval(ticker); ticker = undefined;
        // Fade the snowflake out, then the ticket step fades in where it was.
        waiting.classList.add('booking-leaving');
        window.setTimeout(() => { waiting.hidden = true; ticketStep.hidden = false; }, 150);
      } else if (!status.opensAt) {
        window.clearTimeout(poll); stop(); showNotice(); say('Rombooking er ikke åpnet ennå. Kom tilbake senere.');
      } else {
        const remaining = Date.parse(status.opensAt) - status.serverTime;
        deadline = performance.now() + remaining;
        showNotice();
        say('');
        countdown.hidden = false; render(); ticker ??= window.setInterval(render, 250);
        // Check again at the opening time, and at least once a minute in case it changes.
        checkIn(Math.min(Math.max(remaining, 500), 60000));
      }
    } catch {
      if (opened) return;
      showNotice();
      say('Kunne ikke sjekke om rombookingen er åpen. Prøver igjen …');
      checkIn(5000);
    }
  }
  // Timers can lag in background tabs and on sleeping devices.
  document.addEventListener('visibilitychange', () => { if (!document.hidden && ticker !== undefined) void check(api('status')); });
  void check(first);
}
