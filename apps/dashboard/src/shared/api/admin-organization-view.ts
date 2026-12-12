/**
 * What the staff console's URL may hold (D-44). Apart from `admin-organizations.ts` so the route's search parser,
 * which loads with the shell, does not bring the console's schemas with it.
 */
export const ADMIN_ORGANIZATIONS_SEARCH_MAX = 100;

/** `attention`: over a limit first, then a sudden drop, then the most recently active. */
export const ADMIN_ORGANIZATION_SORTS = ['attention', 'name', 'activity', 'created'] as const;
export type AdminOrganizationSort = (typeof ADMIN_ORGANIZATION_SORTS)[number];

/** An offset into the sorted, filtered list; a page past the end answers an empty page, never an error. */
export const ADMIN_ORGANIZATION_CURSOR = /^(0|[1-9]\d{0,5})$/;
