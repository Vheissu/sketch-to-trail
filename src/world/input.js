// Keyboard and touch input for the ride.
//
// Keys: left/right steer (and whip in the air), up pedals (hands off in the
// air), down brakes (nose down in the air), space crouches and pops on
// release. On a touch screen each action has a thumb button; a thumb on the
// steering pair can slide from one to the other without lifting.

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

const STEERING = new Set(['left', 'right']);

export function createInput() {
  const held = new Set();
  // Each finger on a button, by pointer id: which action it is holding.
  const fingers = new Map();
  const buttons = [];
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
  const refresh = () => {
    for (const b of buttons) {
      let down = false;
      for (const f of fingers.values()) if (f.el === b.el) down = true;
      b.el.classList.toggle('is-down', down);
    }
  };
  const onBlur = () => {
    held.clear();
    fingers.clear();
    refresh();
  };
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);

  /** The steering button under a point, with a little slack around it. */
  function steeringAt(x, y) {
    for (const b of buttons) {
      if (!STEERING.has(b.action)) continue;
      const r = b.el.getBoundingClientRect();
      if (x >= r.left - 14 && x <= r.right + 14 && y >= r.top - 40 && y <= r.bottom + 30) return b;
    }
    return null;
  }

  return {
    /** Wire an on-screen button to an action. */
    bindButton(el, action) {
      if (!el) return;
      buttons.push({ el, action });
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        // Keep the finger's moves and its release even if it slides off.
        el.setPointerCapture?.(e.pointerId);
        fingers.set(e.pointerId, { action, el });
        refresh();
        listeners.any.forEach((fn) => fn());
      });
      el.addEventListener('pointermove', (e) => {
        const f = fingers.get(e.pointerId);
        if (!f || !STEERING.has(f.action)) return;
        const other = steeringAt(e.clientX, e.clientY);
        if (other && other.el !== f.el) {
          f.action = other.action;
          f.el = other.el;
          refresh();
        }
      });
      const lift = (e) => {
        if (!fingers.delete(e.pointerId)) return;
        refresh();
      };
      el.addEventListener('pointerup', lift);
      el.addEventListener('pointercancel', lift);
      el.addEventListener('lostpointercapture', lift);
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    },
    read() {
      const on = (action) => {
        if (held.has(action)) return true;
        for (const f of fingers.values()) if (f.action === action) return true;
        return false;
      };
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
