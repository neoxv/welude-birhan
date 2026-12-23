/**
 * Fails if a module touches a database schema that belongs to another module, in a migration, in a
 * table definition or in SQL written by hand. A module's schema has the name of its folder.
 *
 * Usage: node scripts/check-table-ownership.ts [api directory]
 */
import { existsSync, globSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import ts from 'typescript';

const api = process.argv[2] ?? 'apps/api';
const modules = [
  ...new Set(
    [
      ...globSync('src/modules/*', { cwd: api }),
      ...(existsSync(join(api, 'migrations')) ? globSync('migrations/*', { cwd: api }) : []),
    ].map((path) => basename(path)),
  ),
];
const looksLikeSql =
  /\b(select|insert\s+into|update|delete\s+from|from|join|references|lock\s+table)\b/i;
const problems: string[] = [];

/** Reports each mention of another module's schema, such as `people.person` or `"people"."person"`. */
function checkSql(sql: string, owner: string | undefined, where: string): void {
  const code = sql.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const other of modules) {
    if (other === owner) continue;
    const mention =
      new RegExp(`(?<![\\w."])"?${other}"?\\s*\\.\\s*"?\\w+`, 'i').exec(code) ??
      new RegExp(`\\bschema\\s+(if\\s+not\\s+exists\\s+)?"?${other}\\b`, 'i').exec(code);
    if (mention) problems.push(`${where} uses ${mention[0]}, which belongs to ${other}`);
  }
}

for (const path of globSync('migrations/*/*.sql', { cwd: api })) {
  const owner = path.split(/[\\/]/)[1];
  checkSql(readFileSync(join(api, path), 'utf8'), owner, path);
}

for (const path of globSync('src/**/*.ts', { cwd: api })) {
  const owner = /^src[\\/]modules[\\/]([^\\/]+)/.exec(path)?.[1];
  const source = ts.createSourceFile(
    path,
    readFileSync(join(api, path), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const visit = (node: ts.Node): void => {
    const where = `${path}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`;
    if (ts.isCallExpression(node) && node.expression.getText(source) === 'pgSchema') {
      const [name] = node.arguments;
      if (!name || !ts.isStringLiteral(name) || name.text !== owner) {
        problems.push(`${where} defines tables outside the module's own schema`);
      }
    }
    if (ts.isTemplateExpression(node)) {
      const text = [node.head, ...node.templateSpans.map((span) => span.literal)]
        .map((part) => part.text)
        .join(' ? ');
      if (looksLikeSql.test(text)) checkSql(text, owner, where);
    } else if (ts.isStringLiteralLike(node) && looksLikeSql.test(node.text)) {
      checkSql(node.text, owner, where);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

if (problems.length > 0) {
  console.error(problems.join('\n'));
  console.error('\nAsk the other module through its index.ts instead. See CONTRIBUTING.md.');
  process.exitCode = 1;
} else {
  console.log(`No module uses the tables of another (${modules.length} checked)`);
}
