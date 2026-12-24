import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { expect, test } from 'vitest';

/**
 * A request that is not a GET counts as something that the user does, and keeps the session alive.
 * So a query that sends one, such as a search by name, must never be sent again by itself.
 */

const source = import.meta.dirname;
const senders = { request: 1, command: 0, saveFile: 0 } as const;

interface Query {
  where: string;
  /** What its `queryFn` sends, with `?` for a method that is not written out. */
  methods: string[];
  isOnlyWhenAsked: boolean;
}

/** Every object with a `queryFn`, which is how the options of a query are written. */
function queries(): Query[] {
  const found: Query[] = [];
  for (const path of globSync('**/*.{ts,tsx}', { cwd: source })) {
    const file = ts.createSourceFile(
      path,
      readFileSync(join(source, path), 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    );
    const methodsIn = (node: ts.Node, methods: string[] = []): string[] => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        const name = node.expression.text;
        if (name in senders) {
          const method = node.arguments[senders[name as keyof typeof senders]];
          methods.push(method && ts.isStringLiteral(method) ? method.text : '?');
        }
      }
      ts.forEachChild(node, (child) => void methodsIn(child, methods));
      return methods;
    };
    const visit = (node: ts.Node): void => {
      if (ts.isObjectLiteralExpression(node)) {
        const queryFn = node.properties.find(
          (property) => property.name && property.name.getText(file) === 'queryFn',
        );
        if (queryFn) {
          found.push({
            where: `${path}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}`,
            methods: methodsIn(queryFn),
            isOnlyWhenAsked: node.properties.some(
              (property) =>
                ts.isSpreadAssignment(property) &&
                property.expression.getText(file) === 'onlyWhenAsked',
            ),
          });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  return found;
}

test('a query that sends anything but a GET is never sent again by itself', () => {
  const all = queries();
  const changing = all.filter(({ methods }) => methods.some((method) => method !== 'GET'));

  // Otherwise this would have stopped finding them.
  expect(all.length).toBeGreaterThan(20);
  expect(changing.length).toBeGreaterThan(5);
  // Each of these needs `...onlyWhenAsked` from `api.ts` among its options.
  expect(changing.filter(({ isOnlyWhenAsked }) => !isOnlyWhenAsked)).toEqual([]);
});

test('what keeps such a query from being sent by itself is defined once', () => {
  const defining = globSync('**/*.{ts,tsx}', { cwd: source }).filter((path) =>
    /\b(const|let|var)\s+onlyWhenAsked\b/.test(readFileSync(join(source, path), 'utf8')),
  );

  expect(defining).toEqual(['api.ts']);
});
