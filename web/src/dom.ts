export function required<T extends Element>(selector: string, type: { new(): T }): T {
  const item = document.querySelector(selector);
  if (!(item instanceof type)) throw new Error('Missing page element: ' + selector);
  return item;
}

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, css?: string, text?: string): HTMLElementTagNameMap[K] {
  const item = document.createElement(tag);
  if (css) item.className = css;
  if (text !== undefined) item.textContent = text;
  return item;
}
