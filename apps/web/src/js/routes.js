// Routes and the client-side access decision.
//
// IMPORTANT: this decides what the page SHOWS. It is not security. Every protected action is refused by
// the database (RLS and the staff functions) and by the server (packages/auth). A person who edits this
// file still gets no data from the database without the right role and an MFA session.

export const STAFF_ROLES = ['support', 'operations', 'admin'];

const KNOWN = [
  '', 'search', 'sign-in', 'sign-up', 'recover', 'reset', 'account', 'account/security', 'staff',
  'flights/passengers', 'flights/review', 'trips', 'trip',
  'hotels', 'hotels/property', 'hotels/guest', 'hotels/review',
  'car-rentals', 'car-rentals/vehicle', 'car-rentals/driver', 'car-rentals/review',
  'holidays', 'holidays/package', 'holidays/review',
  'cruises', 'cruises/sailing', 'cruises/review',
];

// Parses the URL hash into a route. Query parameters after '?' are returned as params (search and trip ids).
// Fragments that carry sign-in tokens are handled separately.
export function parseRoute(hash) {
  const raw = (hash || '').replace(/^#/, '');
  if (raw.includes('access_token=')) return { name: 'auth-callback', params: {} };
  const [pathPart = '', query = ''] = raw.split('?');
  const clean = pathPart.replace(/^\/+/, '').replace(/\/+$/, '');
  if (clean === 'search') {
    return { name: 'search', params: Object.fromEntries(new URLSearchParams(query)) };
  }
  // Hotel search and property pages keep their dates, guests and filters in the URL, so a link restores the page.
  // Car rental search and vehicle pages keep their places, dates and filters in the URL too.
  // Holiday and cruise pages keep their search and selection in the URL too, so a link restores the page.
  const QUERY_ROUTES = ['hotels', 'hotels/property', 'car-rentals', 'car-rentals/vehicle',
    'holidays', 'holidays/package', 'holidays/review', 'cruises', 'cruises/sailing', 'cruises/review'];
  if (QUERY_ROUTES.includes(clean)) {
    return { name: clean, params: Object.fromEntries(new URLSearchParams(query)) };
  }
  if (!KNOWN.includes(clean)) return { name: 'not-found', params: {} };
  const params = clean === 'trip' ? Object.fromEntries(new URLSearchParams(query)) : {};
  return { name: clean === '' ? 'home' : clean, params };
}

// session: null, or { aal: 'aal1' | 'aal2' | null, role: string | null, hasFactor: boolean }
// Returns { action: 'show' } or { action: 'redirect', to: '#/...' }.
export function accessFor(route, session) {
  switch (route.name) {
    case 'home':
    case 'search':
    case 'sign-in':
    case 'sign-up':
    case 'recover':
    case 'reset':
    case 'auth-callback':
    case 'not-found':
      return { action: 'show' };
    case 'account':
    case 'account/security':
    case 'trips':
    case 'trip':
      return session ? { action: 'show' } : { action: 'redirect', to: '#/sign-in' };
    // The traveller and review steps show a sign-in prompt in place, so the selection is not lost on redirect.
    case 'flights/passengers':
    case 'flights/review':
    // Hotels follow the same rule: the sign-in prompt sits in place, and the room selection is kept.
    case 'hotels':
    case 'hotels/property':
    case 'hotels/guest':
    case 'hotels/review':
    case 'car-rentals':
    case 'car-rentals/vehicle':
    case 'car-rentals/driver':
    case 'car-rentals/review':
    case 'holidays':
    case 'holidays/package':
    case 'holidays/review':
    case 'cruises':
    case 'cruises/sailing':
    case 'cruises/review':
      return { action: 'show' };
    case 'staff': {
      if (!session) return { action: 'redirect', to: '#/sign-in' };
      if (!STAFF_ROLES.includes(session.role)) return { action: 'redirect', to: '#/account' };
      if (session.aal !== 'aal2') {
        return { action: 'redirect', to: session.hasFactor ? '#/sign-in' : '#/account/security' };
      }
      return { action: 'show' };
    }
    default:
      return { action: 'redirect', to: '#/' };
  }
}
