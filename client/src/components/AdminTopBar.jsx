// Page-header extras for admin pages: the optional search box. The bell and
// the account menu now live once in the layout's top-right header (DashboardHeader).
function AdminTopBar({ search, onSearchChange, searchPlaceholder = 'Search...' }) {
  if (!onSearchChange) return null;
  return (
    <input
      value={search}
      onChange={(e) => onSearchChange(e.target.value)}
      placeholder={searchPlaceholder}
      className="hidden sm:block border border-brand-ink/15 rounded-full px-4 py-2 text-sm bg-brand-surface w-48 lg:w-64 focus:outline-none focus:ring-2 focus:ring-brand-primary shrink-0"
    />
  );
}

export default AdminTopBar;
