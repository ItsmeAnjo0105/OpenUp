// LGU roles on the client: what the sidebar shows and which LGU pages open.
// The server enforces the same rules on every request (server/lguAccess.js);
// this only keeps people from landing on pages whose data they can't load.
export const LGU_ROLE_LABEL = { admin: 'LGU Administrator', gad: 'GAD Personnel', sk: 'SK Personnel' };
export const PERSONNEL_PAGES = ['/lgu/overview', '/lgu/risk-summary', '/lgu/heatmap', '/lgu/report', '/lgu/wellness-index', '/lgu/psychologists', '/lgu/programs', '/lgu/profile'];
export const ADMIN_ONLY_PAGES = ['/lgu/personnel'];

export const lguRoleOf = (user) => (user?.role === 'lgu' ? (user.lgu_role || 'admin') : null);
export const lguHomeFor = (lguRole) => (lguRole && lguRole !== 'admin' ? '/lgu/overview' : '/lgu/dashboard');

export function canOpenLguPage(lguRole, path) {
  if (!path.startsWith('/lgu/')) return true;
  if (lguRole === 'admin' || !lguRole) return path !== '/lgu/overview';
  return PERSONNEL_PAGES.includes(path);
}
