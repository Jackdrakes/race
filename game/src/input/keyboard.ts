const directions = {
  KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down',
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
} as const;

export function keyboard(onReset: () => void) {
  const held = new Set<string>();
  const clear = () => held.clear();
  const down = (event: KeyboardEvent) => {
    if (event.altKey || event.metaKey || event.ctrlKey || event.target instanceof HTMLInputElement
      || event.target instanceof HTMLTextAreaElement || (event.target instanceof HTMLElement && event.target.isContentEditable)) return;
    if (Object.hasOwn(directions, event.code)) {
      event.preventDefault();
      held.add(event.code);
    } else if (event.code === 'KeyR' && !event.repeat) {
      onReset();
    }
  };
  const up = (event: KeyboardEvent) => held.delete(event.code);
  window.addEventListener('keydown', down);
  window.addEventListener('keyup', up);
  window.addEventListener('blur', clear);
  const pressed = (...codes: string[]) => Number(codes.some(code => held.has(code)));
  return {
    active: () => held.size > 0,
    tilt: () => ({
      pitch: pressed('KeyW', 'ArrowUp') - pressed('KeyS', 'ArrowDown'),
      roll: pressed('KeyD', 'ArrowRight') - pressed('KeyA', 'ArrowLeft'),
    }),
    dispose() {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', clear);
    },
  };
}
