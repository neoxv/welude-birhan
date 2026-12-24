import type { ReactNode } from 'react';
import styles from './table.module.css';

interface Column<Row> {
  label: string;
  cell: (row: Row) => ReactNode;
}

interface Props<Row> {
  /** What the table lists, for people who do not see it. */
  name: string;
  /** The first column names the row. */
  columns: [Column<Row>, ...Column<Row>[]];
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  /** On a phone, puts what belongs to a row under each other, instead of scrolling sideways. */
  stacked?: boolean;
}

/** A table that scrolls sideways within itself where the screen is too narrow for it. */
export function Table<Row>(props: Props<Row>) {
  const { name, columns, rows, rowKey, stacked = false } = props;
  const [first, ...others] = columns;
  return (
    <div
      className={`${styles.scroll} ${stacked ? styles.stacked : ''}`}
      role="group"
      aria-label={name}
      tabIndex={0}
    >
      {/* Browsers take what is not laid out as a table for none, unless it has these roles. */}
      <table className={styles.table} aria-label={name} role="table">
        <thead role="rowgroup">
          <tr role="row">
            {columns.map(({ label }) => (
              <th key={label} scope="col" role="columnheader">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((row) => (
            <tr key={rowKey(row)} role="row">
              <th scope="row" role="rowheader">
                {first.cell(row)}
              </th>
              {others.map(({ label, cell }) => (
                <td key={label} role="cell" data-label={label}>
                  {cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
