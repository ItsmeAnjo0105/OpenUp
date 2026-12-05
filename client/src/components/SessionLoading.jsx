// Shown only on the very first load of a session (never between sidebar clicks):
// the app's background and a small spinner instead of a blank white page.
function SessionLoading() {
  return (
    <div className="h-dvh flex items-center justify-center bg-brand-bg" role="status" aria-label="Loading">
      <span className="w-8 h-8 rounded-full border-[3px] border-brand-primary/20 border-t-brand-primary animate-spin" />
    </div>
  );
}

export default SessionLoading;
