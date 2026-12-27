import { element } from '../../dom.ts';
import type { MarketNode } from '../../models/market.ts';
import { filteredPlaces, goodsText, placeLabel } from '../../services/market-routing.ts';

export function makeCombo(input: HTMLInputElement, list: HTMLUListElement, items: MarketNode[], onSelect?: (node: MarketNode) => void) {
  let selected: MarketNode | null = null;
  let options: MarketNode[] = [];
  let active = -1;
  let opened = false;
  const lifetime = new AbortController();
  const {signal} = lifetime;
  let blurTimer: ReturnType<typeof setTimeout> | undefined;

  function choose(node: MarketNode, notify = true) {
    selected = node;
    input.value = placeLabel(node);
    close();
    if (notify) onSelect?.(node);
  }
  function focusOption(i: number) {
    active = i;
    for (const [j, option] of [...list.children].entries()) option.setAttribute('aria-selected', String(j === active && !!options[j]));
    const child = list.children[active];
    if (child) {
      input.setAttribute('aria-activedescendant', child.id);
      child.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }
  function show() {
    opened = true;
    const search = selected && input.value === placeLabel(selected) ? '' : input.value;
    options = filteredPlaces(items, search);
    list.replaceChildren();
    if (!options.length) list.append(element('li', 'no-results', 'No matching locations'));
    for (const [idx, node] of options.entries()) {
      const row = element('li', 'suggestion');
      row.id = list.id + '-' + idx;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', 'false');
      row.append(element('span', 'suggestion-name', placeLabel(node)));
      const goods = goodsText(node);
      if (goods) row.append(element('span', 'suggestion-goods', goods));
      row.addEventListener('pointerdown', event => { if (event.pointerType === 'mouse') event.preventDefault(); });
      row.addEventListener('click', () => { input.focus({ preventScroll: true }); choose(node); });
      list.append(row);
    }
    active = -1;
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    input.removeAttribute('aria-activedescendant');
  }
  function close() {
    opened = false;
    active = -1;
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  input.addEventListener('input', () => { selected = null; show(); }, {signal});
  input.addEventListener('click', () => { if (!opened) show(); }, {signal});
  input.addEventListener('blur', () => {
    clearTimeout(blurTimer);
    blurTimer = setTimeout(() => { if (!input.matches(':focus')) close(); }, 120);
  }, {signal});
  input.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!opened) show();
      if (options.length) focusOption(active < 0 && event.key === 'ArrowUp' ? options.length - 1
        : (active + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length);
    } else if (event.key === 'Escape' && opened) {
      event.preventDefault(); close();
    } else if (event.key === 'Enter' && opened && options.length) {
      if (active >= 0 || !selected) {
        event.preventDefault();
        choose(options[Math.max(0, active)]);
      } else close();
    } else if (event.key === 'Tab') {
      close();
    }
  }, {signal});

  return {
    choose,
    dispose(){lifetime.abort();clearTimeout(blurTimer);list.replaceChildren();close();},
    get() {
      if (selected) return selected;
      const matches = filteredPlaces(items, input.value);
      return input.value.trim() && matches.length === 1 ? matches[0] : null;
    },
  };
}

