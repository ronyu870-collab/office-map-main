import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { reviewed, retainedFiles } from './draft-coverage-catalog.mjs';
import { scanWorkspace } from './draft-coverage-scan.mjs';

export function signature(entry) {
  const fields = Object.entries(entry.controls).map(([name, controls]) => name + '(' + Object.entries(controls)
    .map(([tag, count]) => tag + (count > 1 ? '*' + count : '')).join(',') + ')');
  if (entry.hooks.length) {
    const counts = new Map();
    for (const name of entry.hooks) counts.set(name,(counts.get(name) ?? 0)+1);
    fields.push('@' + [...counts].map(([name,count]) => name + (count > 1 ? '*' + count : '')).join(','));
  }
  return fields.join(' ');
}

function inventory(path, declaration) {
  const tree = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
  for (const statement of tree.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const item of statement.declarationList.declarations) {
      if (item.name.getText(tree) !== declaration || !item.initializer) continue;
      let data = item.initializer;
      while (ts.isAsExpression(data) || ts.isSatisfiesExpression(data)) data = data.expression;
      if (ts.isObjectLiteralExpression(data)) return data.properties.map(prop => prop.name.getText(tree));
      if (ts.isNewExpression(data) && data.arguments && ts.isArrayLiteralExpression(data.arguments[0])) {
        return data.arguments[0].elements.map(element => element.text);
      }
    }
  }
  throw Error('Missing inventory ' + declaration);
}

export function reviewCoverage(scanned, catalog, registry, displayed) {
  const errors = [];
  const policies = new Map();
  const connected = new Set();
  const declared = new Set();
  for (const [file, expected, forms, exception] of catalog) {
    if (policies.has(file)) errors.push(file + ' duplicate review');
    policies.set(file, true);
    const found = scanned[file];
    if (!found) { errors.push(file + ' stale review'); continue; }
    if (signature(found) !== expected) errors.push(file + ' changed controls, review ' + signature(found));
    const owners = forms.split(' ').filter(Boolean);
    if (!owners.length && !exception?.trim()) errors.push(file + ' missing draft or exemption');
    for (const form of owners) {
      if (!registry.includes(form)) errors.push(file + ' unknown form ' + form);
      declared.add(form);
    }
    for (const form of found.bindings) {
      if (!owners.includes(form)) errors.push(file + ' undeclared form ' + form);
      // Explicit protected reason fields use a shared controller. The AI file
      // parser delegates to the same composer as aiQuestion.
      if (found.hooks.length || expected.includes('ProtectedReasonDialog') ||
          (file === 'features/colliers-ai/client/drafts.ts' &&
          scanned['features/colliers-ai/client/ColliersAiWorkspace.tsx']?.hooks.includes('useFormDraft'))) {
        connected.add(form);
      }
    }
  }
  for (const file of Object.keys(scanned)) if (!policies.has(file)) errors.push(file + ' unreviewed editor ' + signature(scanned[file]));
  for (const form of registry) {
    if (!declared.has(form) || !connected.has(form)) errors.push('No active draft binding for ' + form);
    if (!displayed.includes(form)) errors.push('Not in health inventory ' + form);
  }
  for (const form of displayed) if (!registry.includes(form)) errors.push('Stale health entry ' + form);
  if (displayed.length !== new Set(displayed).size) errors.push('Duplicate health entries');
  return { errors, covered: connected.size, total: registry.length,
    files: Object.keys(scanned).length, editors: Object.values(scanned).reduce((n, row) => n + Object.keys(row.controls).length, 0),
    exemptions: catalog.filter(row => !row[2]).length };
}

export function check(root = process.cwd()) {
  const scanned = scanWorkspace(root);
  const registry = inventory(join(root,'src/lib/drafts/registry.ts'), 'DRAFT_FORMS');
  const health = join(root,'src/lib/drafts/coverage.ts');
  const report = reviewCoverage(scanned, reviewed, registry, inventory(health,'attached'));
  const retained = inventory(health, 'retained');
  for (const form of retained) if (!registry.includes(form)) report.errors.push('Stale retained form ' + form);
  const reachableForms = new Set();
  for (const [file,,forms] of reviewed) {
    if (scanned.reachable.has(file)) {
      if (retainedFiles.has(file)) report.errors.push(file + ' reactivated a retained entry. Recheck routing, recovery and coverage.');
      for (const form of forms.split(' ').filter(Boolean)) reachableForms.add(form);
    } else if (!retainedFiles.has(file)) report.errors.push(file + ' not reachable from app pages. Check routing and the health inventory.');
  }
  for (const file of retainedFiles) if (!scanned[file]) report.errors.push('Stale retained source ' + file);
  for (const form of registry) if (reachableForms.has(form) === retained.includes(form)) report.errors.push('Review active/retained state of ' + form);
  return { ...report, retained: retained.length };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const report = check();
  if (report.errors.length) {
    console.error(report.errors.join('\n'));
    process.exitCode = 1;
  } else console.log('Draft coverage passed. ' + report.covered + '/' + report.total + ' forms (' +
    report.retained + ' retained), ' + report.files + ' files, ' + report.editors + ' editor/control groups, ' +
    report.exemptions + ' reviewed exclusions.');
}
