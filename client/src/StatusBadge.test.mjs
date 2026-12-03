import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const { renderToStaticMarkup } = require('react-dom/server');
const Module = require('node:module');
const sourcePath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'StatusBadge.tsx');
const source = require('node:fs').readFileSync(sourcePath, 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.ReactJSX,
    target: ts.ScriptTarget.ES2020,
  },
}).outputText;
const loadedModule = new Module(sourcePath, module);
loadedModule.filename = sourcePath;
loadedModule.paths = Module._nodeModulePaths(path.dirname(sourcePath));
loadedModule._compile(compiled, sourcePath);
const { StatusBadge } = loadedModule.exports;

const statuses = [
  ['draft', 'Draft', 'status-draft'],
  ['pending_approval', 'Pending approval', 'status-pending_approval'],
  ['changes_requested', 'Changes requested', 'status-changes_requested'],
  ['approved', 'Approved', 'status-approved'],
  ['released', 'Released', 'status-released'],
  ['corrections_requested', 'Corrections requested', 'status-corrections_requested'],
  ['conditionally_accepted', 'Conditionally accepted', 'status-conditionally_accepted'],
  ['accepted', 'Accepted', 'status-accepted'],
  ['declined', 'Declined', 'status-declined'],
  ['current', 'Current', 'status-current'],
  ['superseded', 'Superseded', 'status-superseded'],
];

test('StatusBadge renders every mapped label and tone', () => {
  for (const [status, label, tone] of statuses) {
    const markup = renderToStaticMarkup(StatusBadge({ status }));
    assert.ok(markup.includes(`class="status-badge ${tone}"`), `${status} should use ${tone}`);
    assert.ok(markup.includes(`>${label}</span>`), `${status} should display ${label}`);
  }
});

test('StatusBadge renders unknown values unchanged with the draft tone', () => {
  const markup = renderToStaticMarkup(StatusBadge({ status: 'awaiting_review' }));
  assert.ok(markup.includes('class="status-badge status-draft"'));
  assert.ok(markup.includes('>awaiting_review</span>'));
});
