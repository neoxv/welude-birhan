/** Whether the database refused a change because of this constraint or unique index. */
export function violates(error: unknown, constraint: string): boolean {
  const cause =
    error instanceof Error ? (error.cause as { constraint?: string } | undefined) : undefined;
  return cause?.constraint === constraint;
}
