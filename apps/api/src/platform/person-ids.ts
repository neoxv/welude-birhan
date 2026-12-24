/**
 * What becomes of each column that holds the id of a Person when two records of one person are joined.
 *
 * - `moves`: the module writes the id of the kept record in its place, in its part of the merge.
 * - `stays`: it is a record of what was so, such as a log. Whoever reads it asks
 *   `People.presentIds` who the person is now.
 *
 * A module declares every such column of its own, as `table.column`. A test looks for ids of people
 * in the whole database, so that a new column cannot be forgotten.
 */
export type PersonIds = Readonly<Record<string, 'moves' | 'stays'>>;
