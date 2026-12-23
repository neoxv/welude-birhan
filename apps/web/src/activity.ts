/** When the user of this page last did something, so that an unattended session can end. */
let lastActiveAt = Date.now();
let lastReportAt = Date.now();

export function noteActivity(): void {
  lastActiveAt = Date.now();
}

for (const event of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchmove']) {
  window.addEventListener(event, noteActivity, { passive: true, capture: true });
}

export const idleSeconds = () => Math.max(0, Math.floor((Date.now() - lastActiveAt) / 1000));

/** Called when a request takes `idleSeconds` to the server. */
export function noteReport(): void {
  lastReportAt = Date.now();
}

/** Whether the server has gone a minute without hearing that the user is still active. */
export const isReportDue = () => lastActiveAt > lastReportAt && Date.now() - lastReportAt >= 60_000;
