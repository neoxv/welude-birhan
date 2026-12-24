/** Two people, whichever way round. */
export type PairOfIds = readonly [string, string];

/** The same as it is stored: the lesser id first. */
export const idsOf = (pair: PairOfIds) => {
  const [oneId, otherId] = [...pair].sort() as [string, string];
  return { oneId, otherId };
};
export const keyOf = (pair: PairOfIds) => [...pair].sort().join(' ');
