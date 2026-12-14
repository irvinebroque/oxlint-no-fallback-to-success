import { propertyName, stringValue } from './ast.mjs';
import { find, guarded, implies, rule as defineRule, same } from './flow.mjs';
import { origin, unwrap } from './value-origin.mjs';

const success = new Set([
  'committed',
  'succeeded',
  'success',
  'delivered',
  'completed',
  'accepted',
]);
const discriminants = new Set([
  'action',
  'outcome',
  'status',
  'kind',
  'state',
  'disposition',
  'type',
  'result',
]);
const field = (node) => (node?.type === 'Identifier' ? node.name : node && propertyName(node));

function outcome(value) {
  const node = unwrap(value);
  if (node?.type !== 'ObjectExpression') {
    return stringValue(node);
  }
  const status = node.properties.find((prop) => discriminants.has(propertyName(prop)));
  return stringValue(status?.value);
}

function subject(source, expr) {
  const value = origin(source, expr);
  if (discriminants.has(field(value)) || discriminants.has(field(expr))) {
    return value;
  }
}

function compared(source, test) {
  test = unwrap(test);
  if (test?.type !== 'BinaryExpression' || !['===', '=='].includes(test.operator)) {
    return;
  }
  for (const [expr, tag] of [
    [test.left, test.right],
    [test.right, test.left],
  ]) {
    if (stringValue(tag) !== undefined) {
      return subject(source, expr);
    }
  }
}

function validated(source, node, input, handled) {
  return guarded(node, (test, truth) =>
    implies(test, truth, (part, positive) => {
      if (
        !positive ||
        part.type !== 'CallExpression' ||
        propertyName(part.callee) !== 'includes' ||
        !same(source, input, part.arguments[0])
      ) {
        return false;
      }
      const list = origin(source, part.callee.object);
      if (list.type !== 'ArrayExpression') {
        return false;
      }
      const rest = list.elements.map(stringValue).filter((label) => !handled.has(label));
      return (
        rest.length === 0 ||
        (rest.length === 1 && (success.has(rest[0]) || ['ok', 'done'].includes(rest[0])))
      );
    }),
  );
}

function tag(test) {
  return stringValue(test.left) ?? stringValue(test.right);
}

export const rule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow default switch arms, chained ternaries, or fallthrough returns that map unknown status or outcome discriminants to a success value.',
    },
  },
  ...defineRule(
    /committed|succeeded|success|delivered|completed|accepted|\\u/u,
    (source, report) => {
      function check(node, input, handled) {
        if (!input || handled.size < 2 || validated(source, node, input, handled)) {
          return;
        }
        report(
          node,
          'An unrecognized result becomes success. Map every variant explicitly and reject unknown input before recording success.',
        );
      }
      return {
        ConditionalExpression(node) {
          if (!success.has(outcome(node.alternate))) {
            return;
          }
          const input = compared(source, node.test);
          const handled = new Set();
          for (
            let p = node;
            p.type === 'ConditionalExpression' && same(source, input, compared(source, p.test));
            p = p.parent
          ) {
            handled.add(tag(p.test));
            if (p.parent.alternate !== p) {
              break;
            }
          }
          check(node.alternate, input, handled);
        },
        SwitchStatement(node) {
          const input = subject(source, node.discriminant);
          const fallback = node.cases.find((item) => !item.test);
          if (!input || !fallback) {
            return;
          }
          const ret = find(
            fallback,
            (n) => n.type === 'ReturnStatement' && success.has(outcome(n.argument)),
          );
          if (ret) {
            check(
              ret,
              input,
              new Set(
                node.cases.map((item) => stringValue(item.test)).filter((x) => x !== undefined),
              ),
            );
          }
        },
        ReturnStatement(node) {
          if (!success.has(outcome(node.argument)) || node.parent.type !== 'BlockStatement') {
            return;
          }
          const list = node.parent.body;
          let input;
          const handled = new Set();
          for (let i = list.indexOf(node) - 1; i >= 0; i--) {
            const prev = list[i];
            if (prev.type === 'VariableDeclaration' && prev.kind === 'const') {
              continue;
            }
            if (
              prev.type !== 'IfStatement' ||
              !find(prev.consequent, (n) => n.type === 'ReturnStatement')
            ) {
              break;
            }
            const nextSubject = compared(source, prev.test);
            if (!nextSubject || (input && !same(source, input, nextSubject))) {
              break;
            }
            input = nextSubject;
            handled.add(tag(prev.test));
          }
          check(node, input, handled);
        },
      };
    },
  ),
};

export default {
  meta: { name: 'oxlint-no-fallback-to-success' },
  rules: {
    'no-fallback-to-success': rule,
  },
};
