/**
 * The small language email templates are written in. Pure: no I/O.
 *
 *   {{name}}                          the value of a variable
 *   {{#if name}} ... {{/if}}          shown only when the variable has something in it
 *   {{#if name}} ... {{else}} ... {{/if}}
 *   {{#unless name}} ... {{/unless}}  shown only when the variable is empty
 *
 * A variable that a template does not offer is refused when the template is saved, so a typing mistake never reaches a customer.
 * Values are plain text: whoever draws the message escapes them for the place they go to.
 */

export type Node =
  | { kind: 'text'; text: string }
  | { kind: 'var'; name: string }
  | { kind: 'if'; name: string; negate: boolean; then: Node[]; otherwise: Node[] };

export type Parsed = { ok: true; nodes: Node[] } | { ok: false; error: string };

const TAG = /\{\{\s*([^{}]*?)\s*\}\}/g;
const NAME = /^[A-Za-z][A-Za-z0-9]*$/;

export function parseTemplate(source: string): Parsed {
  const root: Node[] = [];
  const stack: { node: Extract<Node, { kind: 'if' }>; closing: string; inElse: boolean }[] = [];
  const target = (): Node[] => {
    const top = stack[stack.length - 1];
    if (top === undefined) return root;
    return top.inElse ? top.node.otherwise : top.node.then;
  };
  let last = 0;
  for (const match of source.matchAll(TAG)) {
    const at = match.index;
    if (at > last) target().push({ kind: 'text', text: source.slice(last, at) });
    last = at + match[0].length;
    const tag = match[1] ?? '';
    const open = /^#(if|unless)\s+(\S+)$/.exec(tag);
    if (open !== null) {
      const name = open[2] ?? '';
      if (!NAME.test(name)) return { ok: false, error: `“${name}” is not a name this template can use.` };
      const node: Extract<Node, { kind: 'if' }> = { kind: 'if', name, negate: open[1] === 'unless', then: [], otherwise: [] };
      target().push(node);
      stack.push({ node, closing: open[1] ?? 'if', inElse: false });
      continue;
    }
    if (tag === 'else') {
      const top = stack[stack.length - 1];
      if (top === undefined) return { ok: false, error: 'There is an “else” with no “if” before it.' };
      if (top.inElse) return { ok: false, error: 'An “if” can have only one “else”.' };
      top.inElse = true;
      continue;
    }
    const close = /^\/(if|unless)$/.exec(tag);
    if (close !== null) {
      const top = stack[stack.length - 1];
      if (top === undefined) return { ok: false, error: `There is a closing “${tag}” with nothing open.` };
      if (top.closing !== close[1]) return { ok: false, error: `A “${top.closing}” was opened but closed with “${tag}”.` };
      stack.pop();
      continue;
    }
    if (!NAME.test(tag)) return { ok: false, error: tag === '' ? 'There is an empty pair of braces.' : `“{{${tag}}}” is not understood. A variable is a single word such as {{orderNumber}}.` };
    target().push({ kind: 'var', name: tag });
  }
  if (last < source.length) target().push({ kind: 'text', text: source.slice(last) });
  const open = stack[stack.length - 1];
  if (open !== undefined) return { ok: false, error: `An “${open.closing}” was opened and never closed. Add {{/${open.closing}}}.` };
  if (/\{\{|\}\}/.test(source.replace(TAG, ''))) return { ok: false, error: 'A pair of braces is not closed.' };
  return { ok: true, nodes: root };
}

/** Every variable a template uses, once each, in the order it first uses them. */
export function variablesUsed(nodes: readonly Node[]): string[] {
  const seen: string[] = [];
  const walk = (list: readonly Node[]): void => {
    for (const n of list) {
      if (n.kind === 'text') continue;
      if (!seen.includes(n.name)) seen.push(n.name);
      if (n.kind === 'if') {
        walk(n.then);
        walk(n.otherwise);
      }
    }
  };
  walk(nodes);
  return seen;
}

const filled = (value: string | undefined): boolean => value !== undefined && value.trim() !== '';

export function renderNodes(nodes: readonly Node[], values: Readonly<Record<string, string>>): string {
  let out = '';
  for (const n of nodes) {
    if (n.kind === 'text') out += n.text;
    else if (n.kind === 'var') out += values[n.name] ?? '';
    else out += renderNodes(filled(values[n.name]) !== n.negate ? n.then : n.otherwise, values);
  }
  return out;
}

/** Renders a template, or returns what is wrong with it. */
export function renderTemplate(source: string, values: Readonly<Record<string, string>>): { ok: true; text: string } | { ok: false; error: string } {
  const parsed = parseTemplate(source);
  return parsed.ok ? { ok: true, text: renderNodes(parsed.nodes, values) } : parsed;
}

/** What is wrong with a template given the variables it may use, in a sentence for the person editing it; null when it is fine. */
export function problemWith(source: string, allowed: readonly string[]): string | null {
  const parsed = parseTemplate(source);
  if (!parsed.ok) return parsed.error;
  const unknown = variablesUsed(parsed.nodes).filter((name) => !allowed.includes(name));
  if (unknown.length === 0) return null;
  return unknown.length === 1 ? `{{${unknown[0] ?? ''}}} is not offered here. Pick one from the list of values.` : `${unknown.map((n) => `{{${n}}}`).join(', ')} are not offered here. Pick from the list of values.`;
}
