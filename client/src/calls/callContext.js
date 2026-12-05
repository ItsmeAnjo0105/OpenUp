import { createContext, useContext, useEffect, useRef } from 'react';

// The active call (1:1 session or group session) lives above the routes, so
// moving between dashboard pages never ends it. Components use useCall() to
// start/join, read its state, or open the call panel.
export const CallContext = createContext(null);

export function useCall() {
  return useContext(CallContext) || { call: null, available: false };
}

// Run `fn` for live call-related events (group session updates, ring updates).
export function useCallEvents(fn) {
  const ctx = useContext(CallContext);
  const ref = useRef(fn);
  useEffect(() => { ref.current = fn; }, [fn]);
  useEffect(() => (ctx?.subscribe ? ctx.subscribe((e) => ref.current?.(e)) : undefined), [ctx]);
}
