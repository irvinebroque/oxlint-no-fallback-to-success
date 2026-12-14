# oxlint-no-fallback-to-success

An Oxlint JavaScript plugin that disallows `switch` `default` arms, chained ternaries, and early-return fallthroughs that map unrecognized status or outcome discriminants to a success value.

## The Problem

External APIs, webhook providers, job queues, and distributed workflows evolve by adding new status variants—such as `'expired'`, `'quarantined'`, `'requires_action'`, `'cancelled'`, or `'partial'`. When branching logic handles known non-success states and falls through to `'success'`, `'committed'`, `'delivered'`, `'completed'`, `'succeeded'`, or `'accepted'`, any unexpected value silently **fails open**:

- **False payment and order confirmations**: A webhook emitting a newly added `'requires_action'` or `'expired'` event falls into `default: return { status: 'committed' }` and marks an unpaid order complete.
- **Silent message loss in queues**: A consumer handling `'retry'` and `'skip'` in a ternary chain treats an unexpected `'quarantined'` disposition as `'completed'` and acknowledges the message.
- **Corrupted workflow state**: An early-return `if` chain records `'delivered'` or `'accepted'` when an upstream service introduces a new error state, masking failures from alerts and retries.

TypeScript exhaustiveness checks only protect strictly typed internal unions; at runtime boundaries (JSON responses, webhook payloads, persisted strings, untyped JS), unknown variants bypass static types unless the code fails closed.

## Problematic Code

The rule inspects discriminant identifiers and properties named `action`, `outcome`, `status`, `kind`, `state`, `disposition`, `type`, or `result` when two or more variants are matched and the fallback produces a success string (`committed`, `succeeded`, `success`, `delivered`, `completed`, `accepted`) or an object carrying one of those strings under a discriminant key.

### Chained ternary falling back to success

```ts
export function mapOutcome(res: { kind: string }) {
  return res.kind === 'skip'
    ? 'ignored'
    : res.kind === 'retry'
      ? 'retry'
      : 'completed';
}
```

### `switch` `default` arm returning success

```ts
export function applyAction(res: { action: string }) {
  switch (res.action) {
    case 'skip':
      return { status: 'skipped' };
    case 'reject':
      return { status: 'rejected' };
    default:
      return { status: 'committed' };
  }
}
```

### Early-return `if` chain falling through to success

```ts
export function classify(status: string) {
  if (status === 'failed') return 'failed';
  if (status === 'pending') return 'pending';
  return 'succeeded';
}
```

### Incomplete runtime allowlist

Guarding with `.includes()` only suppresses the error when every remaining variant in the allowlist is an explicit success tag (`ok`, `done`, or one of the success strings):

```ts
export function run(res: { kind: string }) {
  if (!['skip', 'retry', 'unknown'].includes(res.kind)) {
    throw new Error('Unexpected kind');
  }
  if (res.kind === 'skip') return 'skip';
  if (res.kind === 'retry') return 'retry';
  return 'success'; // 'unknown' still falls through to 'success'
}
```

## Safe Alternatives

### Map success explicitly and fail closed on unknown variants

```ts
export function mapOutcome(res: { kind: string }) {
  return res.kind === 'skip'
    ? 'ignored'
    : res.kind === 'saved'
      ? 'completed'
      : 'retry';
}

export function applyAction(res: { action: string }) {
  switch (res.action) {
    case 'skip':
      return { status: 'skipped' };
    case 'reject':
      return { status: 'rejected' };
    case 'commit':
      return { status: 'committed' };
    default:
      throw new Error(`Unknown action: ${res.action}`);
  }
}
```

### Guard the final variant explicitly before returning success

```ts
export function classify(res: { type: string }) {
  if (res.type === 'failed') return 'failed';
  if (res.type === 'pending') return 'pending';
  if (res.type !== 'done') {
    throw new Error(`Unexpected result type: ${res.type}`);
  }
  return 'delivered';
}
```

### Validate against a closed runtime allowlist

```ts
export function classify(res: { kind: string }) {
  if (!['bad', 'pending', 'ok'].includes(res.kind)) {
    throw new Error(`Unexpected kind: ${res.kind}`);
  }
  if (res.kind === 'bad') return 'bad';
  if (res.kind === 'pending') return 'pending';
  return 'success';
}
```

## Usage

Install the plugin alongside Oxlint:

```bash
npm install --save-dev oxlint oxlint-no-fallback-to-success
```

Add it to `.oxlintrc.json`:

```json
{
  "jsPlugins": ["oxlint-no-fallback-to-success"],
  "rules": {
    "oxlint-no-fallback-to-success/no-fallback-to-success": "error"
  }
}
```

You can also import the rule directly to compose it into a custom Oxlint plugin:

```js
import { rule as noFallbackToSuccess } from 'oxlint-no-fallback-to-success';

export default {
  meta: { name: 'my-plugin' },
  rules: {
    'no-fallback-to-success': noFallbackToSuccess,
  },
};
```

## Development

```bash
npm install
npm test
```

## License

MIT © Brendan Irvine-Broque — see [LICENSE](LICENSE).
