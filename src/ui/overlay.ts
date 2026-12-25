// Things that sit above the page: dialogs, menus, toasts and chart tooltips.
// Open ones are kept in a stack so Escape (and the phone's back button) closes
// the top one first.

import { h, esc, clamp } from '../core/util.ts';
import { icon } from './icons.ts';

export interface ModalOptions {
  title?: string;
  body?: string | Node;
  footer?: string;
  className?: string;
  onClose?: () => void;
}
export interface Modal {
  el: HTMLElement;
  body: HTMLElement;
  close: () => void;
}
export interface ToastOptions {
  action?: string;
  onAction?: () => void;
  ms?: number;
}
export interface MenuItem {
  label?: string;
  icon?: string;
  dot?: string;
  onClick?: () => void;
  danger?: boolean;
  checked?: boolean;
  sep?: boolean;
  heading?: string;
}

const root = (): HTMLElement => document.getElementById('overlays') as HTMLElement;
const stack: Array<{ close: () => void; el: HTMLElement }> = [];

/** Keep the page out of the tab order and accessibility tree while any overlay is open. */
function syncAppInert(): void {
  const app = document.getElementById('app');
  if (!app) return;
  const locked = stack.length > 0;
  app.toggleAttribute('inert', locked);
  if (locked) app.setAttribute('aria-hidden', 'true');
  else app.removeAttribute('aria-hidden');
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
function focusableIn(el: HTMLElement): HTMLElement[] {
  return Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((n) => n.getClientRects().length > 0 && !n.closest('[hidden], [inert]'));
}

// Tab and Shift+Tab cycle inside the topmost modal or menu.
if (typeof document !== 'undefined') document.addEventListener('keydown', (e) => {
  if (e.key !== 'Tab' || !stack.length) return;
  const top = stack[stack.length - 1].el;
  const items = focusableIn(top);
  if (!items.length) { e.preventDefault(); return; }
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement as HTMLElement | null;
  if (e.shiftKey) {
    if (active === first || !items.includes(active)) { e.preventDefault(); last.focus(); }
  } else if (active === last || !items.includes(active)) {
    e.preventDefault();
    first.focus();
  }
});

export function openModal({ title = '', body = '', footer = '', className = '', onClose }: ModalOptions = {}): Modal {
  const el = h(`
    <div class="overlay">
      <div class="modal ${className}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <header class="modal-head"><h2>${esc(title)}</h2><button class="icon-btn" data-close aria-label="Close">${icon('x')}</button></header>
        <div class="modal-body"></div>
        ${footer ? `<footer class="modal-foot">${footer}</footer>` : ''}
      </div>
    </div>`);
  const bodyEl = el.querySelector('.modal-body') as HTMLElement;
  if (typeof body === 'string') bodyEl.innerHTML = body; else bodyEl.append(body);

  const previous = document.activeElement as HTMLElement | null;
  let pressedBackdrop = false;
  const entry = { close, el };
  function close(): void {
    const i = stack.indexOf(entry);
    if (i < 0) return;
    stack.splice(i, 1);
    el.remove();
    syncAppInert();
    onClose?.();
    if (previous?.isConnected) previous.focus({ preventScroll: true });
  }
  // Only a press that both starts and ends on the backdrop closes: dragging a
  // selection out of a text box must not.
  el.addEventListener('pointerdown', (e) => { pressedBackdrop = e.target === el; });
  el.addEventListener('click', (e) => {
    if (e.target === el && pressedBackdrop) close();
    else if ((e.target as Element).closest('[data-close]')) close();
  });
  root().append(el);
  stack.push(entry);
  syncAppInert();
  const first = (el.querySelector('[autofocus]') || el.querySelector('.modal-body input, .modal-body textarea, .modal-body select, .modal-foot .primary')) as HTMLElement | null;
  first?.focus({ preventScroll: true });
  return { el, body: bodyEl, close };
}

/** Close whatever is on top. Returns false when nothing was open. */
export function closeTop(): boolean {
  const top = stack[stack.length - 1];
  if (!top) return false;
  top.close();
  return true;
}
export const hasOverlay = (): boolean => stack.length > 0;
export function closeAll(): void {
  while (stack.length) stack[stack.length - 1].close();
}

/** A small menu beside the element that opened it. */
export function popMenu(anchor: Element, items: MenuItem[]): { close: () => void } {
  const backdrop = h('<div class="menu-backdrop"></div>');
  const menu = h('<div class="menu" role="menu"></div>');
  for (const item of items) {
    if (item.sep) { menu.append(h('<div class="menu-sep"></div>')); continue; }
    if (item.heading) { menu.append(h(`<div class="menu-label">${esc(item.heading)}</div>`)); continue; }
    const btn = h(`<button class="menu-item ${item.danger ? 'danger' : ''}" role="menuitem">
      ${item.dot ? `<i class="dot" style="--c: var(--c-${esc(item.dot)})"></i>` : item.icon ? icon(item.icon, 18) : ''}
      <span>${esc(item.label)}</span>${item.checked ? `<i class="tick">${icon('check', 16)}</i>` : ''}</button>`);
    btn.addEventListener('click', () => { entry.close(); item.onClick?.(); });
    menu.append(btn);
  }
  const entry = {
    close(): void {
      const i = stack.indexOf(entry);
      if (i < 0) return;
      stack.splice(i, 1);
      backdrop.remove();
      menu.remove();
      syncAppInert();
    },
    el: menu,
  };
  backdrop.addEventListener('pointerdown', (e) => { e.preventDefault(); entry.close(); });
  root().append(backdrop, menu);
  const a = anchor.getBoundingClientRect();
  const m = menu.getBoundingClientRect();
  const below = a.bottom + 6 + m.height <= window.innerHeight - 8;
  menu.style.left = `${clamp(a.right - m.width < 8 ? a.left : a.right - m.width, 8, window.innerWidth - m.width - 8)}px`;
  menu.style.top = `${below ? a.bottom + 6 : Math.max(8, a.top - m.height - 6)}px`;
  stack.push(entry);
  syncAppInert();
  (menu.querySelector('.menu-item') as HTMLElement | null)?.focus();
  return entry;
}

export function toast(message: string, { action = '', onAction, ms = 3600 }: ToastOptions = {}): void {
  const host = document.getElementById('toasts') as HTMLElement;
  const el = h(`<div class="toast" role="status"><span>${esc(message)}</span>${action ? `<button>${esc(action)}</button>` : ''}</div>`);
  const remove = () => el.remove();
  el.querySelector('button')?.addEventListener('click', () => { remove(); onAction?.(); });
  while (host.children.length >= 2) host.firstElementChild?.remove();
  host.append(el);
  setTimeout(remove, action ? Math.max(ms, 5200) : ms);
}

export function confirmDialog(message: string, { title = 'Are you sure?', ok = 'Delete', danger = true }: { title?: string; ok?: string; danger?: boolean } = {}): Promise<boolean> {
  return new Promise((resolve) => {
    let answer = false;
    const modal = openModal({
      title,
      className: 'narrow',
      body: `<p>${esc(message)}</p>`,
      footer: `<span class="spacer"></span><button class="btn" data-close>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(ok)}</button>`,
      onClose: () => resolve(answer),
    });
    (modal.el.querySelector('[data-ok]') as HTMLElement).addEventListener('click', () => { answer = true; modal.close(); });
  });
}

/** Ask for one line of text. Resolves null when dismissed. */
export function promptDialog(title: string, { value = '', placeholder = '', ok = 'Save', type = 'text', note = '' }: { value?: string; placeholder?: string; ok?: string; type?: string; note?: string } = {}): Promise<string | null> {
  return new Promise((resolve) => {
    let answer: string | null = null;
    const modal = openModal({
      title,
      className: 'narrow',
      body: `<form><input type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off" autofocus>${note ? `<p class="muted" style="margin-top:10px;font-size:13px">${esc(note)}</p>` : ''}</form>`,
      footer: '<span class="spacer"></span><button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>' + esc(ok) + '</button>',
      onClose: () => resolve(answer),
    });
    const input = modal.body.querySelector('input') as HTMLInputElement;
    const submit = (e?: Event) => { e?.preventDefault(); answer = input.value; modal.close(); };
    (modal.body.querySelector('form') as HTMLFormElement).addEventListener('submit', submit);
    (modal.el.querySelector('[data-ok]') as HTMLElement).addEventListener('click', submit);
    input.select();
  });
}

// ---- Chart tooltips: one floating label, shown on hover and on keyboard focus ----

let tip: HTMLElement | null = null;
function showTip(target: HTMLElement): void {
  tip ||= h('<div class="tip" role="tooltip" hidden></div>');
  if (!tip.isConnected) document.body.append(tip);
  // The value leads and the label follows; both arrive as text, never as markup.
  tip.replaceChildren();
  const value = document.createElement('b');
  value.textContent = target.dataset.tipValue || '';
  tip.append(value, document.createTextNode(target.dataset.tip ? `  ${target.dataset.tip}` : ''));
  tip.hidden = false;
  const r = target.getBoundingClientRect();
  const t = tip.getBoundingClientRect();
  tip.style.left = `${clamp(r.left + r.width / 2 - t.width / 2, 6, window.innerWidth - t.width - 6)}px`;
  tip.style.top = `${r.top - t.height - 8 < 6 ? r.bottom + 8 : r.top - t.height - 8}px`;
}
const hideTip = (): void => { if (tip) tip.hidden = true; };

/** Call once: any element with data-tip-value gets a tooltip. */
export function installTooltips(): void {
  const find = (e: Event): HTMLElement | null => (e.target instanceof Element ? e.target.closest('[data-tip-value]') as HTMLElement | null : null);
  document.addEventListener('pointerover', (e) => { const t = find(e); if (t) showTip(t); });
  document.addEventListener('pointerout', (e) => { if (find(e)) hideTip(); });
  document.addEventListener('focusin', (e) => { const t = find(e); if (t) showTip(t); });
  document.addEventListener('focusout', hideTip);
  document.addEventListener('scroll', hideTip, true);
}