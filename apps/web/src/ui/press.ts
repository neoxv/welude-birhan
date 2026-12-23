/** Whether a mouse button or finger is down. A tap also sends mouse events, after the finger is up. */
let isPressed = false;
let waiting: (() => void)[] = [];

const press = () => {
  isPressed = true;
};
const release = () => {
  isPressed = false;
  const ready = waiting;
  waiting = [];
  // The click follows the release at once, and must still find its button where it was pressed.
  setTimeout(() => ready.forEach((work) => work()));
};
for (const type of ['pointerdown', 'mousedown']) addEventListener(type, press, true);
for (const type of ['pointerup', 'pointercancel', 'mouseup']) addEventListener(type, release, true);

/**
 * Runs the work now, or once the present press is over. For anything that moves the page when a field
 * is left: pressing a button leaves the field first, and a button that moves is never clicked.
 */
export function afterPress(work: () => void): void {
  if (isPressed) waiting.push(work);
  else work();
}
