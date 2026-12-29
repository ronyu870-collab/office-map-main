import ts from 'typescript';

// Only authenticated application operations have a trusted user to attribute.
// Audit ingestion cannot audit itself. Auth, private drafts and anonymous links
// follow their own deliberately separate privacy / delivery contracts.
const exclusions = new Set([
  'auth/complete-password-change', 'auth/request-password-reset', 'audit-events', 'audit-events/critical',
  'drafts/[action]', 'intelligence/pitch/v2/drafts',
  ...['unlock','tour-request','telemetry'].map(suffix => 'intelligence/pitch/shared/[shareId]/' + suffix),
]);

export function inspectOutcomeCoverage(path, source) {
  const route = path.replace(/^src\/app\/api\//, '').replace(/\/route\.[jt]s$/, '');
  const entry = route.split('/').map(part => part.startsWith('[') ? 'item' : part).join('/');
  const methods = new Set(['POST','PUT','DELETE','PATCH']);
  if (/^(?:admin\/|map\/(building-photos|sales-materials)$|oss$|lease-submission\/export$|research\/ai\/|quarterly-research(?:\/|$))/.test(route)) methods.add('GET');
  const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const declared = new Map();
  const exposed = new Map();
  let imported = false;
  for (const node of tree.statements) {
    const exported = node.modifiers?.some(mod => mod.kind === ts.SyntaxKind.ExportKeyword);
    if (ts.isImportDeclaration(node) && node.moduleSpecifier.text === '@/src/lib/audit/routeOutcome') {
      const bindings = node.importClause?.namedBindings;
      imported = bindings && ts.isNamedImports(bindings) && bindings.elements.some(e =>
        !e.propertyName && !e.isTypeOnly && e.name.text === 'withAuditOutcome');
    }
    if (ts.isVariableStatement(node)) {
      for (const decl of node.declarationList.declarations) {
        const local = decl.name.getText();
        const init = decl.initializer;
        declared.set(local, !!init && ts.isCallExpression(init) && init.expression.getText() === 'withAuditOutcome'
          && init.arguments.length === 2 && ts.isStringLiteral(init.arguments[0]) && init.arguments[0].text === entry);
        if (exported) exposed.set(local, local);
      }
    }
    if (ts.isFunctionDeclaration(node) && exported && node.name) exposed.set(node.name.text, node.name.text);
    if (ts.isExportDeclaration(node) && node.exportClause && ts.isNamedExports(node.exportClause)) {
      for (const item of node.exportClause.elements) exposed.set(item.name.text, (item.propertyName ?? item.name).text);
    }
  }
  const checked = [...exposed].filter(([method]) => methods.has(method));
  const excluded = exclusions.has(route);
  const gaps = checked.filter(([,local]) => excluded ? imported : !imported || !declared.get(local)).map(([method]) => method);
  return { count: excluded ? 0 : checked.length, gaps, excluded };
}
