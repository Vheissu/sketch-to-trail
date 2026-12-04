// Keyboard and touch input for the ride.

const KEYS = {
  ArrowLeft: 'left',
  a: 'left',
  A: 'left',
  ArrowRight: 'right',
  d: 'right',
  D: 'right',
  ArrowDown: 'brake',
  s: 'brake',
  S: 'brake',
  ' ': 'pop',
  Spacebar: 'pop',
  ArrowUp: 'pedal',
  w: 'pedal',
  W: 'pedal',
};

export function createInput() {
  const held = new Set();
  const touch = { left: false, right: false, brake: false, pedal: false, pop: false };
  const listeners = { restart: [], any: [] };

  const onKeyDown = (e) => {
    if (e.target && /input|textarea|select/i.test(e.target.tagName)) return;
    if (e.key === 'r' || e.key === 'R') {
      listeners.restart.forEach((fn) => fn());
      return;
    }
    const action = KEYS[e.key];
    if (!action) return;
    held.add(action);
    e.preventDefault();
    listeners.any.forEach((fn) => fn());
  };
  const onKeyUp = (e) => {
    const action = KEYS[e.key];
    if (action) held.delete(action);
  };
  const onBlur = () => {
    held.clear();
    for (const k of Object.keys(touch)) touch[k] = false;
  };
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);

  return {
    /** Wire an on-screen button to an action. */
    bindButton(el, action) {
      if (!el) return;
      const set = (value) => (e) => {
        e.preventDefault();
        touch[action] = value;
        el.classList.toggle('is-down', value);
        if (value) listeners.any.forEach((fn) => fn());
      };
      el.addEventListener('pointerdown', set(true));
      el.addEventListener('pointerup', set(false));
      el.addEventListener('pointercancel', set(false));
      el.addEventListener('pointerleave', set(false));
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    },
    read() {
      const on = (action) => held.has(action) || touch[action];
      return {
        steer: (on('right') ? 1 : 0) - (on('left') ? 1 : 0),
        brake: on('brake'),
        pedal: on('pedal'),
        pop: on('pop'),
      };
    },
    onRestart(fn) {
      listeners.restart.push(fn);
    },
    onAny(fn) {
      listeners.any.push(fn);
    },
    clear() {
      onBlur();
    },
  };
}
