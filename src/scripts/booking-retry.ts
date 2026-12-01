// Counts down a server-requested wait, like the resend timer on a one-time code.
export function createRetryCountdown(buttons: HTMLButtonElement[], notice: HTMLElement, label: (button: HTMLButtonElement) => string, done: () => void) {
  let deadline = 0;
  let timer: number | undefined;
  const seconds = () => Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
  // Use instead of re-enabling a button directly, so a running countdown is respected.
  const release = (button: HTMLButtonElement) => {
    const left = seconds();
    button.disabled = left > 0;
    button.textContent = left > 0 ? `Prøv igjen om ${left} s` : label(button);
  };
  const render = () => {
    const left = seconds();
    buttons.forEach(release);
    notice.textContent = left > 0 ? `Du kan prøve igjen om ${left} ${left === 1 ? 'sekund' : 'sekunder'}.` : 'Du kan prøve igjen nå.';
    if (!left) { window.clearInterval(timer); timer = undefined; done(); }
  };
  return {
    release,
    waiting: () => seconds() > 0,
    start(wait: number) {
      deadline = Math.max(deadline, performance.now() + wait * 1000);
      notice.hidden = false;
      timer ??= window.setInterval(render, 250);
      render();
    },
  };
}
