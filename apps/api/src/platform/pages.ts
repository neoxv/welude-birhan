/** How many entries a list shows at a time. */
export const PAGE_SIZE = 50;

/** One page of a list that is there as a whole. The first one is 1. */
export const pageOf = <T>(all: readonly T[], page: number) => ({
  items: all.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
  total: all.length,
  pageSize: PAGE_SIZE,
});
