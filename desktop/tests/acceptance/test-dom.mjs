// Minimaler DOM für Headless-Bedienwege; absichtlich ohne Browser oder Fremdpakete.
export class TestNode {
  constructor(tagName = 'div') {
    this.tagName = tagName.toLowerCase();
    this.children = [];
    this.parentNode = null;
    this.listeners = new Map();
    this.attributes = {};
    this.dataset = {};
    this.style = {};
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.hidden = false;
    this.files = [];
    this._text = '';
  }
  set textContent(value) { this.replaceChildren(); this._text = String(value); }
  get textContent() { return this._text + this.children.map(node => node.textContent).join(''); }
  append(...nodes) { for (const node of nodes) this.appendChild(node); }
  appendChild(node) { if (typeof node === 'string') node = new TestText(node); node.parentNode = this; this.children.push(node); return node; }
  replaceChildren(...nodes) { for (const child of this.children) child.parentNode = null; this.children = []; this._text = ''; this.append(...nodes); }
  prepend(...nodes) { for (const node of nodes.reverse()) { node.parentNode = this; this.children.unshift(node); } }
  remove() { const parent = this.parentNode; if (!parent) return; parent.children = parent.children.filter(child => child !== this); this.parentNode = null; }
  contains(node) { return node === this || this.children.some(child => child.contains?.(node)); }
  get firstChild() { return this.children[0] ?? null; }
  get lastChild() { return this.children[this.children.length - 1] ?? null; }
  get nextSibling() { const siblings = this.parentNode?.children ?? []; return siblings[siblings.indexOf(this) + 1] ?? null; }
  get previousSibling() { const siblings = this.parentNode?.children ?? []; const index = siblings.indexOf(this); return index > 0 ? siblings[index - 1] : null; }
  setAttribute(name, value) { this.attributes[name] = String(value); this[name] = String(value); }
  removeAttribute(name) { delete this.attributes[name]; delete this[name]; }
  getAttribute(name) { const value = this.attributes[name]; return value === undefined ? null : String(value); }
  closest(tag) {
    const wanted = tag.toLowerCase();
    let current = this;
    while (current) { if (current.tagName === wanted) return current; current = current.parentNode; }
    return null;
  }
  addEventListener(name, callback) { const list = this.listeners.get(name) ?? []; list.push(callback); this.listeners.set(name, list); }
  async fire(name) {
    for (const callback of this.listeners.get(name) ?? []) await callback({ target: this, preventDefault() {} });
    // Im Browser loest ein Klick auf einen Submit-Knopf das submit-Ereignis seines Formulars aus.
    if (name === 'click' && this.getAttribute('type') === 'submit') {
      const form = this.closest('form');
      if (form) await form.fire('submit');
    }
    await new Promise(resolve => setImmediate(resolve));
  }
  querySelectorAll(tag) { return descendants(this).filter(node => node !== this && node.tagName === tag.toLowerCase()); }
  querySelector(tag) { return this.querySelectorAll(tag)[0] ?? null; }
  focus() {}
}
class TestText extends TestNode { constructor(value) { super('#text'); this._text = value; } }
export function descendants(node) { return [node, ...node.children.flatMap(descendants)]; }
export function find(root, tag, predicate) { return descendants(root).find(node => node.tagName === tag && predicate(node)); }
export function button(root, label) {
  // Screenreader-only-Zusätze (Klassen .vh) stehen im textContent, sind aber sichtbar nicht Teil
  // der Beschriftung; deshalb wird der sichtbare Anteil verglichen.
  const visible = node => descendants(node)
    .filter(child => child.tagName !== 'span' || !(child.attributes?.class ?? '').split(' ').includes('vh'))
    .map(child => child.textContent).join('');
  return find(root, 'button', node => visible(node) === label) ?? find(root, 'button', node => node.textContent === label);
}
export function field(root, label) {
  const controls = ['input', 'select', 'textarea'];
  const wrapper = find(root, 'label', node => node.textContent.trim().startsWith(label) && descendants(node).some(child => controls.includes(child.tagName)));
  if (wrapper) return descendants(wrapper).find(node => controls.includes(node.tagName));
  // Label und Steuerelement koennen Geschwister sein (for/id statt Verschachtelung).
  const labelled = find(root, 'label', node => node.textContent.trim() === label || node.textContent.trim().startsWith(label));
  const id = labelled?.attributes?.for;
  if (!id) return undefined;
  return descendants(root).find(node => node.attributes?.id === id && controls.includes(node.tagName));
}
export function makeDocument() {
  const ids = new Map(['navigation', 'view', 'page-title', 'storage-status', 'notice', 'sync-decision', 'main'].map(id => [id, new TestNode('div')]));
  return { ids, document: { createElement: tag => new TestNode(tag), createTextNode: value => new TestText(String(value)), getElementById: id => ids.get(id) } };
}
export async function settle() { await new Promise(resolve => setImmediate(resolve)); await new Promise(resolve => setImmediate(resolve)); }
