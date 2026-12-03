// Client-side navigation without a router library. Pages are matched in App.tsx.
export function navigate(to: string, state: unknown = null): void {
  window.history.pushState(state, '', to);
  window.dispatchEvent(new PopStateEvent('popstate', { state }));
}
