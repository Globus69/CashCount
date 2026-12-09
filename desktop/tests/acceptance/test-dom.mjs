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
  setAttribute(name, value) { this.attributes[name] = String(value); this[name] = String(value); }
  removeAttribute(name) { delete this.attributes[name]; delete this[name]; }
  addEventListener(name, callback) { const list = this.listeners.get(name) ?? []; list.push(callback); this.listeners.set(name, list); }
  async fire(name) { for (const callback of this.listeners.get(name) ?? []) await callback({ target: this, preventDefault() {} }); await new Promise(resolve => setImmediate(resolve)); }
  querySelectorAll(tag) { return descendants(this).filter(node => node !== this && node.tagName === tag.toLowerCase()); }
  querySelector(tag) { return this.querySelectorAll(tag)[0] ?? null; }
  focus() {}
}
class TestText extends TestNode { constructor(value) { super('#text'); this._text = value; } }
export function descendants(node) { return [node, ...node.children.flatMap(descendants)]; }
export function find(root, tag, predicate) { return descendants(root).find(node => node.tagName === tag && predicate(node)); }
export function button(root, label) { return find(root, 'button', node => node.textContent === label); }
export function field(root, label) {
  const wrapper = find(root, 'label', node => node.textContent.trim().startsWith(label) && descendants(node).some(child => ['input', 'select', 'textarea'].includes(child.tagName)));
  return wrapper && descendants(wrapper).find(node => ['input', 'select', 'textarea'].includes(node.tagName));
}
export function makeDocument() {
  const ids = new Map(['navigation', 'view', 'page-title', 'storage-status', 'notice', 'sync-decision', 'main'].map(id => [id, new TestNode('div')]));
  return { ids, document: { createElement: tag => new TestNode(tag), getElementById: id => ids.get(id) } };
}
export async function settle() { await new Promise(resolve => setImmediate(resolve)); await new Promise(resolve => setImmediate(resolve)); }
