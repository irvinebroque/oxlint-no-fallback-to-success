import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import plugin, { rule } from '../src/index.mjs';

const root = resolve(import.meta.dirname, '..');
const pluginPath = join(root, 'src/index.mjs');
const oxlintBin =
  process.env.OXLINT_BIN ??
  (existsSync(join(root, 'node_modules/.bin/oxlint'))
    ? join(root, 'node_modules/.bin/oxlint')
    : 'oxlint');

function lint(t, code, filename = 'case.ts') {
  const dir = mkdtempSync(join(tmpdir(), 'oxlint-no-fallback-to-success-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const configPath = join(dir, '.oxlintrc.json');
  const filePath = join(dir, filename);
  writeFileSync(
    configPath,
    JSON.stringify({
      categories: { correctness: 'off' },
      jsPlugins: [pluginPath],
      rules: {
        'oxlint-no-fallback-to-success/no-fallback-to-success': 'error',
      },
    }),
  );
  writeFileSync(filePath, code);
  const result = spawnSync(oxlintBin, ['-c', configPath, '-f', 'json', filePath], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.ifError(result.error);
  assert.ok(result.status === 0 || result.status === 1, result.stderr || result.stdout);
  return JSON.parse(result.stdout).diagnostics;
}

test('exports plugin metadata and standalone rule', () => {
  assert.equal(plugin.meta.name, 'oxlint-no-fallback-to-success');
  assert.equal(plugin.rules['no-fallback-to-success'], rule);
});

test('flags chained ternaries falling back to a success outcome', (t) => {
  const diagnostics = lint(
    t,
    `export function first(r: { kind: string }) {
      return r.kind === 'skip' ? 'skip' : r.kind === 'bad' ? 'bad' : 'success';
    }
    export function second(r: { kind: string }) {
      return r['kind'] === 'skip' ? 'ignored' : r['kind'] === 'retry' ? 'retry' : 'completed';
    }`,
  );
  assert.equal(diagnostics.length, 2);
  for (const diagnostic of diagnostics) {
    assert.equal(diagnostic.code, 'oxlint-no-fallback-to-success(no-fallback-to-success)');
    assert.match(diagnostic.message, /unrecognized result becomes success/u);
  }
});

test('flags switch default arms returning success strings or outcome objects', (t) => {
  const diagnostics = lint(
    t,
    `export function handle(r: { action: string }) {
      switch (r.action) {
        case 'a': return 1;
        case 'b': return 2;
        default: return { status: 'committed' };
      }
    }
    export function aliased(r: { kind: string }) {
      const op = r.kind;
      switch (op) {
        case 'cancel': return 'cancel';
        case 'retry': return 'retry';
        default: return 'completed';
      }
    }`,
  );
  assert.equal(diagnostics.length, 2);
});

test('flags early-return if chains that fall through to success', (t) => {
  const diagnostics = lint(
    t,
    `export function direct(status: string) {
      if (status === 'a') return 1;
      if (status === 'b') return 2;
      return 'succeeded';
    }
    export function aliased(r: { kind: string }) {
      if (r.kind === 'bad') return 'bad';
      const status = r.kind;
      if (status === 'pending') return 'pending';
      return 'success';
    }
    export function delivered(r: { type: string }) {
      if (r.type === 'bad') return 'bad';
      if (r.type === 'pending') return 'pending';
      return 'delivered';
    }`,
  );
  assert.equal(diagnostics.length, 3);
});

test('flags allowlists that still admit an unhandled non-success variant', (t) => {
  const diagnostics = lint(
    t,
    `export function run(r: { kind: string }) {
      if (!['a', 'b', 'unknown'].includes(r.kind)) throw new Error('bad');
      if (r.kind === 'a') return 'a';
      if (r.kind === 'b') return 'b';
      return 'success';
    }`,
  );
  assert.equal(diagnostics.length, 1);
});

test('allows explicit success mapping, failing closed, and unrelated ternaries', (t) => {
  const diagnostics = lint(
    t,
    `export function ternaryFailClosed(r: { kind: string }) {
      return r.kind === 'skip' ? 'skip' : r.kind === 'ok' ? 'success' : 'failed';
    }
    export function booleanTernary(r: { ok: boolean }) {
      return r.ok ? 'success' : 'failure';
    }
    export function distinctSubjects(r: { kind: string }, s: { kind: string }) {
      return r.kind === 'a' ? 'skip' : s.kind === 'b' ? 'bad' : 'success';
    }
    export function switchFailClosed(r: { type: string }) {
      switch (r.type) {
        case 'a': return 1;
        case 'b': return 2;
        default: throw new Error('unknown');
      }
    }`,
  );
  assert.deepEqual(diagnostics, []);
});

test('allows closed runtime allowlists and explicit final outcome guards', (t) => {
  const diagnostics = lint(
    t,
    `export function allowlistedIf(r: { kind: string }) {
      if (!['bad', 'pending', 'ok'].includes(r.kind)) throw new Error('unknown');
      if (r.kind === 'bad') return 'bad';
      if (r.kind === 'pending') return 'pending';
      return 'success';
    }
    export function allowlistedSwitch(r: { kind: string }) {
      const op = r.kind;
      if (!['cancel', 'retry', 'done'].includes(op)) throw new Error('unknown');
      switch (op) {
        case 'cancel': return 'cancel';
        case 'retry': return 'retry';
        default: return 'completed';
      }
    }
    export function explicitFinalGuard(r: { type: string }) {
      if (r.type === 'bad') return 'bad';
      if (r.type === 'pending') return 'pending';
      if (r.type !== 'done') throw new Error('unknown');
      return 'delivered';
    }`,
  );
  assert.deepEqual(diagnostics, []);
});
