import { propertyName } from './ast.mjs';
import { origin, sameSlot, unwrap } from './value-origin.mjs';
import { setVisitorKeys, walk } from './walk.mjs';

export const isFunction = (node) =>
  node?.type === 'FunctionDeclaration' ||
  node?.type === 'FunctionExpression' ||
  node?.type === 'ArrowFunctionExpression';

export function find(root, predicate, descend = false) {
  let found;
  if (root) {
    walk(root, (node) => {
      if (found || (!descend && isFunction(node))) {
        return false;
      }
      if (predicate(node)) {
        found = node;
        return false;
      }
    });
  }
  return found;
}

export function same(source, a, b, depth = 0) {
  if (!a || !b || depth > 24) {
    return false;
  }
  const left = origin(source, a);
  const right = origin(source, b);
  if (left === right || sameSlot(source, left, right)) {
    return true;
  }
  if (left.type === 'Literal' && right.type === 'Literal') {
    return left.value === right.value;
  }
  return (
    left.type === 'MemberExpression' &&
    right.type === left.type &&
    propertyName(left) !== undefined &&
    propertyName(left) === propertyName(right) &&
    same(source, left.object, right.object, depth + 1)
  );
}

export function exits(node) {
  if (node?.type === 'BlockStatement') {
    return node.body.some(exits);
  }
  if (node?.type === 'TryStatement') {
    return (
      exits(node.finalizer) || (exits(node.block) && (!node.handler || exits(node.handler.body)))
    );
  }
  if (node?.type === 'IfStatement') {
    return exits(node.consequent) && exits(node.alternate);
  }
  return ['ThrowStatement', 'ReturnStatement', 'ContinueStatement', 'BreakStatement'].includes(
    node?.type,
  );
}

// Walk dominating tests. An early return supplies the opposite condition on
// fallthrough. Never borrow a guard from another branch or another callback.
export function guarded(node, accepts) {
  for (let child = node; child.parent && !isFunction(child); child = child.parent) {
    const p = child.parent;
    if (
      (p.type === 'IfStatement' || p.type === 'ConditionalExpression') &&
      p.test !== child &&
      accepts(p.test, child === p.consequent)
    ) {
      return true;
    }
    if (
      p.type === 'LogicalExpression' &&
      p.right === child &&
      p.operator !== '??' &&
      accepts(p.left, p.operator === '&&')
    ) {
      return true;
    }
    if (p.type !== 'BlockStatement') {
      continue;
    }
    for (const prior of p.body) {
      if (prior === child) {
        break;
      }
      if (prior.type !== 'IfStatement') {
        continue;
      }
      if (
        (exits(prior.consequent) && accepts(prior.test, false)) ||
        (exits(prior.alternate) && accepts(prior.test, true))
      ) {
        return true;
      }
    }
  }
  return false;
}

export function rule(pattern, visitors) {
  return {
    create(context) {
      if (!pattern.test(context.sourceCode.text)) {
        return {};
      }
      setVisitorKeys(context.sourceCode.visitorKeys);
      return visitors(
        context.sourceCode,
        (node, message) => {
          context.report({ node, message });
        },
        context,
      );
    },
  };
}

// A condition implies a fact if it is necessary on every way to reach the
// requested truth value. For example, !(busy && !forced) does not imply !busy.
export function implies(test, truth, accept, depth = 0) {
  test = unwrap(test);
  if (!test || depth > 32) {
    return false;
  }
  if (test.type === 'UnaryExpression' && test.operator === '!') {
    return implies(test.argument, !truth, accept, depth + 1);
  }
  if (test.type === 'LogicalExpression' && test.operator !== '??') {
    const left = implies(test.left, truth, accept, depth + 1);
    return truth === (test.operator === '&&')
      ? left || implies(test.right, truth, accept, depth + 1)
      : left && implies(test.right, truth, accept, depth + 1);
  }
  return accept(test, truth);
}
