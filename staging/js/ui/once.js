// Stops a double tap from saving twice.

/** Wrap an async action so a second call while it is running does nothing. */
export function once(action) {
  let running = null;
  return function (...args) {
    if (running) return running;
    running = Promise.resolve(action.apply(this, args)).finally(() => {
      running = null;
    });
    return running;
  };
}
