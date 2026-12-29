import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, posix } from 'node:path';
import ts from 'typescript';

function* candidates(root) {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.isSymbolicLink() || entry.name.startsWith('.') || /^(?:__tests__|__mocks__|__fixtures__|node_modules)$/.test(entry.name)) continue;
    const path = join(root, entry.name);
    if (entry.isDirectory()) yield* candidates(path);
    else if (entry.isFile() && /\.(?:[cm]?[jt]s|[jt]sx)$/.test(path) && !/\.(?:test|spec|stories|d)\.(?:[cm]?[jt]s|[jt]sx)$/.test(path)) yield path;
  }
}

const elements = /^(?:input|textarea|select|form|Input|Textarea|TextArea|Select|Checkbox|Switch|Combobox|FileUpload|MDEditor|AgGridReact|MarkdownEditor|LongTextArea|TagInput|FormField|SearchableSelect|DatePicker|RadioGroup|FileInput|RichTextEditor|ProtectedReasonDialog|[A-Z][a-zA-Z]*Editor)$/;
const listeners = /^(?:on(?:Submit|Input|Change|Paste|Drop|Value|ValueChange|CheckedChange|Save|Publish|Upload|CellValueChanged)(?:Capture)?|contentEditable|dangerouslySetInnerHTML)$/;
const action = /\b(?:(?:handle|on|start|confirm|do|request)(?:Submit|Save|Publish|Upload|Create|Update|Commit|Send)|submit|save|publish|upload|create|commit|send)(?:[A-Z]\w*)?\s*[(}]/;
function editorName(node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if ((ts.isFunctionDeclaration(parent) || ts.isFunctionExpression(parent) || ts.isClassDeclaration(parent)) &&
        parent.name && /^[A-Z]/.test(parent.name.text)) return parent.name.text;
    if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name) && /^[A-Z]/.test(parent.name.text)) return parent.name.text;
  }
  return 'default';
}

// Each named editor and the count of its controls are reviewed. A new form in
// an already-exempt file, or one more input in an old form, must be classified.
export function scanSource(file, source) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true,
    /\.(?:[cm]?js|jsx|tsx)$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const controls = {};
  const bindings = new Set();
  const hooks = [];
  const formTables = new Map();
  function add(node, type) {
    const name = editorName(node);
    const group = controls[name] ??= {};
    group[type] = (group[type] ?? 0) + 1;
  }
  function visit(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      let initializer = node.initializer;
      while (ts.isAsExpression(initializer) || ts.isSatisfiesExpression(initializer)) initializer = initializer.expression;
      if (ts.isObjectLiteralExpression(initializer)) formTables.set(node.name.text, initializer.properties
        .filter(prop => ts.isPropertyAssignment(prop) && ts.isStringLiteral(prop.initializer))
        .map(prop => prop.initializer.text));
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(tree).split('.').at(-1);
      const properties = node.attributes.properties.filter(ts.isJsxAttribute);
      const listener = properties.some(prop => {
        const key = prop.name.getText(tree);
        if (key === 'dangerouslySetInnerHTML') return /<(?:form|input|textarea|select)\b/.test(prop.getText(tree));
        return listeners.test(key) || (key === 'onClick' && action.test(prop.getText(tree)));
      });
      if (elements.test(tag) || listener) add(node, tag);
    } else if (ts.isCallExpression(node)) {
      const name = ts.isIdentifier(node.expression) ? node.expression.text :
        ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : '';
      if (/^use(?:Cloud|FileForm|Form|Control|GridRecord)Draft$/.test(name)) hooks.push(name);
      const first = node.arguments[0];
      if (name === 'gridTask' && node.arguments[1] && ts.isStringLiteral(node.arguments[1])) bindings.add(node.arguments[1].text);
      if (name === 'formDraft' && first) {
        const collect = child => {
          if (ts.isStringLiteral(child)) bindings.add(child.text);
          else if (ts.isElementAccessExpression(child) && ts.isIdentifier(child.expression)) {
            for (const value of formTables.get(child.expression.text) ?? []) bindings.add(value);
          }
          else if (ts.isConditionalExpression(child)) { collect(child.whenTrue); collect(child.whenFalse); }
        };
        collect(first);
      }
      if (['prompt','showOpenFilePicker','useActionState','useFormState','requestSubmit'].includes(name)) add(node, name);
      if (name === 'addEventListener' && first && ts.isStringLiteral(first) && first.text === 'submit') add(node, 'submit');
      if (name === 'createElement' && first && ts.isStringLiteral(first) && elements.test(first.text)) add(node, first.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return { controls, bindings: [...bindings], hooks: [...hooks] };
}
export function scanWorkspace(root) {
  const result = {};
  const imports = new Map();
  const modules = new Map();
  for (const path of candidates(join(root,'src'))) {
    const file = relative(join(root,'src'),path).replaceAll('\\','/');
    const source = readFileSync(path,'utf8');
    modules.set(file.replace(/\.(?:[cm]?[jt]s|[jt]sx)$/, ''), file);
    imports.set(file, ts.preProcessFile(source, true, true).importedFiles.map(dep => dep.fileName));
    if (!/\.(?:[cm]?js|jsx|tsx)$/.test(file) &&
      !/formDraft|createElement|prompt\s*\(|showOpenFilePicker|requestSubmit|addEventListener|useActionState|useFormState|use(?:Cloud|FileForm|Form|Control|GridRecord)Draft/.test(source)) continue;
    const signature = scanSource(file, source);
    if (Object.keys(signature.controls).length || signature.hooks.length || signature.bindings.length) result[file] = signature;
  }
  // Traverse the actual App Router page/layout graph. An editor reachable only
  // through tests or other retired components is not an active business entry.
  const reachable = new Set();
  function visit(file) {
    if (!file || reachable.has(file)) return;
    reachable.add(file);
    for (const ref of imports.get(file) ?? []) {
      if (!ref.startsWith('.') && !ref.startsWith('@/src/')) continue;
      const key = (ref.startsWith('@/src/') ? ref.slice(6) :
        posix.normalize(posix.join(posix.dirname(file),ref))).replace(/\.(?:[cm]?[jt]s|[jt]sx)$/, '');
      visit(modules.get(key) ?? modules.get(key + '/index'));
    }
  }
  for (const file of imports.keys()) if (/^app\/(?:.*\/)?(?:page|layout|default|not-found|error|loading|template|global-error)\.[jt]sx?$/.test(file)) visit(file);
  Object.defineProperty(result, 'reachable', { enumerable: false, value: reachable });
  return result;
}
