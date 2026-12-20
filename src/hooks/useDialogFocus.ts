import { useEffect, useRef } from 'react';

export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button',
  'input:not([type="hidden"])',
  'select',
  'textarea',
  'iframe',
  'audio[controls]',
  'video[controls]',
  'summary',
  '[contenteditable]',
  '[tabindex]',
].join(',');

/** Minimal structural DOM types so core layer logic can be unit-tested in Node. */
export interface FocusableElementLike {
  tagName?: string;
  tabIndex?: number;
  disabled?: boolean;
  hidden?: boolean;
  offsetParent?: unknown;
  isConnected?: boolean;
  focus: () => void;
  getAttribute?: (name: string) => string | null;
  hasAttribute?: (name: string) => boolean;
  closest?: (selector: string) => FocusableElementLike | null;
  parentElement?: FocusableElementLike | null;
  contains?: (node: unknown) => boolean;
  querySelector?: (selector: string) => FocusableElementLike | null;
}

export interface DialogContainerLike extends FocusableElementLike {
  querySelectorAll: (selector: string) => ArrayLike<FocusableElementLike>;
  contains: (node: unknown) => boolean;
}

export interface DocumentLike {
  activeElement: FocusableElementLike | null;
  body: {
    style: { overflow: string };
    contains: (node: unknown) => boolean;
  };
  defaultView?: {
    getComputedStyle?: (el: unknown) => {
      display?: string;
      visibility?: string;
      pointerEvents?: string;
    };
  } | null;
  addEventListener: (type: string, listener: (event: unknown) => void, capture?: boolean) => void;
  removeEventListener: (type: string, listener: (event: unknown) => void, capture?: boolean) => void;
}

export interface KeyEventLike {
  key: string;
  shiftKey?: boolean;
  defaultPrevented?: boolean;
  preventDefault: () => void;
  stopPropagation?: () => void;
}

function getComputedStyleSafe(el: FocusableElementLike, doc?: DocumentLike | null) {
  const view = doc?.defaultView ?? (typeof window !== 'undefined' ? window : null);
  if (view && typeof view.getComputedStyle === 'function') {
    try {
      return (view.getComputedStyle as (target: unknown) => {
        display?: string;
        visibility?: string;
        pointerEvents?: string;
      })(el);
    } catch {
      return null;
    }
  }
  return null;
}

function isInsideDisabledFieldset(el: FocusableElementLike): boolean {
  if (typeof el.closest !== 'function') return false;
  const tag = (el.tagName || '').toUpperCase();
  const isFormControl = ['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(tag);
  if (!isFormControl) return false;

  const fieldset = el.closest('fieldset[disabled]');
  if (!fieldset) return false;

  // Controls inside the first <legend> child of a disabled <fieldset> remain interactive per HTML spec.
  if (typeof fieldset.querySelector === 'function') {
    const firstLegend = fieldset.querySelector('legend');
    if (firstLegend && typeof firstLegend.contains === 'function' && firstLegend.contains(el)) {
      return false;
    }
  }
  return true;
}

/**
 * Checks whether an element is currently visible, enabled, and eligible to receive Tab focus.
 * Handles dynamic state changes: disabled attribute, disabled fieldset, hidden, inert,
 * aria-hidden ancestor, negative tabindex, contenteditable="false", and CSS display/visibility.
 */
export function isElementFocusable(
  el: FocusableElementLike | null | undefined,
  doc?: DocumentLike | null
): el is FocusableElementLike {
  if (!el || typeof el.focus !== 'function') return false;
  if (el.isConnected === false) return false;

  const hasAttr = (name: string) =>
    typeof el.hasAttribute === 'function' ? el.hasAttribute(name) : false;
  const getAttr = (name: string) =>
    typeof el.getAttribute === 'function' ? el.getAttribute(name) : null;

  if (el.disabled === true || hasAttr('disabled')) return false;
  if (isInsideDisabledFieldset(el)) return false;

  if (el.hidden === true || hasAttr('hidden') || hasAttr('inert')) return false;
  if (typeof el.closest === 'function') {
    if (el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
  }

  const tag = (el.tagName || '').toUpperCase();
  if (tag === 'INPUT' && (getAttr('type') || '').toLowerCase() === 'hidden') return false;

  if (hasAttr('contenteditable')) {
    const ce = (getAttr('contenteditable') || '').toLowerCase();
    if (ce === 'false') return false;
  }

  const tabindexAttr = getAttr('tabindex');
  if (tabindexAttr !== null) {
    const parsed = Number.parseInt(tabindexAttr, 10);
    if (Number.isNaN(parsed) || parsed < 0) return false;
  } else if (typeof el.tabIndex === 'number' && el.tabIndex < 0) {
    return false;
  }

  // Walk ancestors for inline/computed display:none or visibility:hidden/collapse
  let current: FocusableElementLike | null | undefined = el;
  let depth = 0;
  while (current && depth < 50) {
    if (current.hidden === true) return false;
    if (typeof current.hasAttribute === 'function') {
      if (current.hasAttribute('hidden') || current.hasAttribute('inert')) return false;
    }
    const style = getComputedStyleSafe(current, doc);
    if (style) {
      if (style.display === 'none') return false;
      if (depth === 0 && (style.visibility === 'hidden' || style.visibility === 'collapse')) {
        return false;
      }
    }
    current = current.parentElement;
    depth += 1;
  }

  // Check element visibility when computed style is unavailable or for collapsed boxes
  const ownStyle = getComputedStyleSafe(el, doc);
  if (ownStyle && (ownStyle.visibility === 'hidden' || ownStyle.visibility === 'collapse')) {
    return false;
  }

  return true;
}

/**
 * Returns all currently focusable elements inside a container, re-evaluated on every call
 * so dynamically added, removed, hidden, or disabled controls are handled accurately.
 */
export function getFocusableElements(
  container: DialogContainerLike | null | undefined,
  doc?: DocumentLike | null
): FocusableElementLike[] {
  if (!container) return [];
  const candidates = Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR));
  return candidates.filter((el) => isElementFocusable(el, doc));
}

export interface DialogLayerEntry {
  id: string;
  getContainer: () => DialogContainerLike | null;
  onClose: () => void;
  closeOnEscape: boolean;
  previousFocus: FocusableElementLike | null;
}

/**
 * Shared dialog-layer manager coordinating stacked/nested dialogs:
 * - Reference-counts body scroll locking (captures overflow at 0→1, restores at 1→0)
 * - Routes Escape, Tab, and Shift+Tab exclusively to the topmost dialog
 * - Restores focus safely when closing the top dialog, never stealing focus when a lower dialog unmounts
 */
export class DialogLayerManager {
  private stack: DialogLayerEntry[] = [];
  private savedOverflow: string | null = null;
  private listenerAttached = false;
  private docOverride: DocumentLike | null;
  private boundKeyDown: (event: unknown) => void;
  private boundFocusIn: (event: unknown) => void;

  constructor(doc?: DocumentLike | null) {
    this.docOverride = doc ?? null;
    this.boundKeyDown = (event) => this.handleKeyDown(event as KeyEventLike);
    this.boundFocusIn = (event) => this.handleFocusIn(event as { target?: unknown });
  }

  private getDoc(): DocumentLike | null {
    if (this.docOverride) return this.docOverride;
    return typeof document !== 'undefined' ? (document as unknown as DocumentLike) : null;
  }

  get size(): number {
    return this.stack.length;
  }

  getTop(): DialogLayerEntry | null {
    return this.stack.length > 0 ? this.stack[this.stack.length - 1] : null;
  }

  isTop(id: string): boolean {
    const top = this.getTop();
    return top !== null && top.id === id;
  }

  getStackIds(): string[] {
    return this.stack.map((entry) => entry.id);
  }

  register(entry: Omit<DialogLayerEntry, 'previousFocus'>): void {
    const doc = this.getDoc();
    if (!doc) return;

    // Avoid duplicate entries for the same dialog id
    if (this.stack.some((item) => item.id === entry.id)) {
      this.update(entry.id, {
        getContainer: entry.getContainer,
        onClose: entry.onClose,
        closeOnEscape: entry.closeOnEscape,
      });
      return;
    }

    const previousFocus = doc.activeElement ?? null;
    const wasEmpty = this.stack.length === 0;
    this.stack.push({ ...entry, previousFocus });

    if (wasEmpty) {
      this.savedOverflow = doc.body.style.overflow;
      doc.body.style.overflow = 'hidden';
      if (!this.listenerAttached) {
        doc.addEventListener('keydown', this.boundKeyDown, true);
        doc.addEventListener('focusin', this.boundFocusIn, true);
        this.listenerAttached = true;
      }
    }
  }

  update(
    id: string,
    patch: Partial<Pick<DialogLayerEntry, 'getContainer' | 'onClose' | 'closeOnEscape'>>
  ): void {
    const item = this.stack.find((entry) => entry.id === id);
    if (!item) return;
    if (patch.getContainer !== undefined) item.getContainer = patch.getContainer;
    if (patch.onClose !== undefined) item.onClose = patch.onClose;
    if (patch.closeOnEscape !== undefined) item.closeOnEscape = patch.closeOnEscape;
  }

  unregister(id: string): void {
    const doc = this.getDoc();
    const index = this.stack.findIndex((entry) => entry.id === id);
    if (index === -1) return;

    const wasTop = index === this.stack.length - 1;
    const [removed] = this.stack.splice(index, 1);

    if (this.stack.length === 0 && doc) {
      if (this.listenerAttached) {
        doc.removeEventListener('keydown', this.boundKeyDown, true);
        doc.removeEventListener('focusin', this.boundFocusIn, true);
        this.listenerAttached = false;
      }
      if (this.savedOverflow !== null) {
        doc.body.style.overflow = this.savedOverflow;
        this.savedOverflow = null;
      }
    }

    if (!wasTop || !doc) return;

    const nextTop = this.getTop();
    const prev = removed.previousFocus;

    if (nextTop) {
      const nextContainer = nextTop.getContainer();
      if (
        prev &&
        doc.body.contains(prev) &&
        isElementFocusable(prev, doc) &&
        nextContainer?.contains(prev)
      ) {
        prev.focus();
      } else {
        this.focusEntry(nextTop);
      }
    } else if (prev && doc.body.contains(prev) && isElementFocusable(prev, doc)) {
      prev.focus();
    }
  }

  focusEntry(entry: DialogLayerEntry | null | undefined): void {
    if (!entry) return;
    const doc = this.getDoc();
    const container = entry.getContainer();
    if (!container) return;

    const focusable = getFocusableElements(container, doc);
    if (focusable.length > 0) {
      focusable[0].focus();
    } else {
      container.focus();
    }
  }

  /** Ensures focus remains inside the topmost dialog (used by MutationObserver after DOM changes). */
  ensureFocusInsideTop(id: string): void {
    const doc = this.getDoc();
    const top = this.getTop();
    if (!doc || !top || top.id !== id) return;

    const container = top.getContainer();
    if (!container) return;

    const active = doc.activeElement;
    if (active && container.contains(active) && isElementFocusable(active, doc)) {
      return;
    }

    this.focusEntry(top);
  }

  handleFocusIn(event: { target?: unknown }): void {
    const doc = this.getDoc();
    const top = this.getTop();
    if (!doc || !top) return;

    const target = event?.target as FocusableElementLike | null | undefined;
    const container = top.getContainer();
    if (!container || !target) return;

    // Allow focus already inside the topmost dialog
    if (container.contains(target)) return;

    this.focusEntry(top);
  }

  handleKeyDown(e: KeyEventLike): void {
    const doc = this.getDoc();
    const top = this.getTop();
    if (!doc || !top) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation?.();
      if (top.closeOnEscape) {
        top.onClose();
      }
      return;
    }

    if (e.key !== 'Tab') return;

    const container = top.getContainer();
    if (!container) return;

    const focusable = getFocusableElements(container, doc);
    if (focusable.length === 0) {
      e.preventDefault();
      e.stopPropagation?.();
      container.focus();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = doc.activeElement;
    const activeIndex = active ? focusable.indexOf(active) : -1;

    if (e.shiftKey) {
      if (activeIndex <= 0) {
        e.preventDefault();
        e.stopPropagation?.();
        last.focus();
      }
    } else {
      if (activeIndex === -1 || activeIndex === focusable.length - 1) {
        e.preventDefault();
        e.stopPropagation?.();
        first.focus();
      }
    }
  }
}

export const dialogLayerManager = new DialogLayerManager();

let dialogIdCounter = 0;

interface UseDialogFocusOptions {
  open: boolean;
  onClose: () => void;
  closeOnEscape?: boolean;
}

/**
 * Manages accessible dialog/drawer behavior via a shared dialog-layer stack:
 * - Coordinates nested dialogs so only the topmost dialog handles Escape, Tab, and focus containment
 * - Reference-counts body scroll locking across overlapping dialogs
 * - Dynamically re-evaluates focusable controls (disabled, hidden, inert, newly added)
 * - Moves focus into the dialog on open and safely restores focus on close
 */
export function useDialogFocus<T extends HTMLElement = HTMLDivElement>({
  open,
  onClose,
  closeOnEscape = true,
}: UseDialogFocusOptions) {
  const containerRef = useRef<T | null>(null);
  const dialogIdRef = useRef<string | null>(null);
  const onCloseRef = useRef(onClose);
  const closeOnEscapeRef = useRef(closeOnEscape);

  onCloseRef.current = onClose;
  closeOnEscapeRef.current = closeOnEscape;

  if (!dialogIdRef.current) {
    dialogIdCounter += 1;
    dialogIdRef.current = `dialog-layer-${dialogIdCounter}`;
  }

  // Keep dynamic callbacks/options synced with the active layer without tearing it down
  useEffect(() => {
    if (!open || !dialogIdRef.current) return;
    dialogLayerManager.update(dialogIdRef.current, {
      onClose: () => onCloseRef.current(),
      closeOnEscape: closeOnEscapeRef.current,
    });
  }, [open, closeOnEscape]);

  useEffect(() => {
    if (!open) return;
    const id = dialogIdRef.current!;

    dialogLayerManager.register({
      id,
      getContainer: () => containerRef.current as unknown as DialogContainerLike | null,
      onClose: () => onCloseRef.current(),
      closeOnEscape: closeOnEscapeRef.current,
    });

    const rafId = window.requestAnimationFrame(() => {
      if (dialogLayerManager.isTop(id)) {
        dialogLayerManager.focusEntry(dialogLayerManager.getTop());
      }
    });

    // If the currently focused control inside this dialog is dynamically disabled, hidden, or removed,
    // recover focus back into the dialog so keyboard users don't fall out to document.body.
    let observer: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined') {
      const container = containerRef.current;
      if (container) {
        observer = new MutationObserver(() => {
          if (dialogLayerManager.isTop(id)) {
            const active = document.activeElement as FocusableElementLike | null;
            const stillValid =
              active &&
              container.contains(active as unknown as Node) &&
              isElementFocusable(active, document as unknown as DocumentLike);
            if (!stillValid) {
              dialogLayerManager.ensureFocusInsideTop(id);
            }
          }
        });
        observer.observe(container, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['disabled', 'hidden', 'inert', 'aria-hidden', 'tabindex', 'style', 'class'],
        });
      }
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      observer?.disconnect();
      dialogLayerManager.unregister(id);
    };
  }, [open]);

  return containerRef;
}
