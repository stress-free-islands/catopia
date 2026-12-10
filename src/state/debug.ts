/** `?debug=1` exposes a handle on `window.__catopia` for inspecting a running build from the console. */
export const debug: Record<string, unknown> | null =
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('debug')
    ? ((window as unknown as Record<string, unknown>).__catopia = {}) as Record<string, unknown>
    : null;
