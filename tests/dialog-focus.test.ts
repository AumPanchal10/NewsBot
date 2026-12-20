import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DialogLayerManager,
  getFocusableElements,
  type DialogContainerLike,
  type DocumentLike,
  type FocusableElementLike,
  type KeyEventLike,
} from '../src/hooks/useDialogFocus.ts';

interface FakeStyle {
  display?: string;
  visibility?: string;
  pointerEvents?: string;
}

class FakeElement implements FocusableElementLike {
  tagName: string;
  tabIndex?: number;
  disabled: boolean;
  hidden: boolean;
  isConnected: boolean;
  parentElement: FakeElement | null = null;
  children: FakeElement[] = [];
  attrs = new Map<string, string>();
  style: FakeStyle = {};
  private doc: FakeDocument;
  private legendChild: FakeElement | null = null;

  constructor(
    doc: FakeDocument,
    tagName: string,
    opts: {
      disabled?: boolean;
      hidden?: boolean;
      tabIndex?: number;
      attrs?: Record<string, string>;
      style?: FakeStyle;
      isConnected?: boolean;
    } = {}
  ) {
    this.doc = doc;
    this.tagName = tagName.toUpperCase();
    this.disabled = Boolean(opts.disabled);
    this.hidden = Boolean(opts.hidden);
    this.tabIndex = opts.tabIndex;
    this.isConnected = opts.isConnected ?? true;
    this.style = { ...opts.style };
    if (opts.attrs) {
      for (const [k, v] of Object.entries(opts.attrs)) {
        this.attrs.set(k, v);
      }
    }
  }

  append(child: FakeElement) {
    child.parentElement = this;
    child.isConnected = this.isConnected;
    this.children.push(child);
    if (child.tagName === 'LEGEND' && !this.legendChild) {
      this.legendChild = child;
    }
    return child;
  }

  removeChild(child: FakeElement) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      this.children.splice(idx, 1);
      child.parentElement = null;
      child.isConnected = false;
    }
  }

  focus() {
    this.doc.activeElement = this;
  }

  getAttribute(name: string): string | null {
    if (name === 'disabled') return this.disabled ? '' : null;
    if (name === 'hidden') return this.hidden ? '' : null;
    return this.attrs.has(name) ? this.attrs.get(name)! : null;
  }

  hasAttribute(name: string): boolean {
    if (name === 'disabled') return this.disabled;
    if (name === 'hidden') return this.hidden;
    return this.attrs.has(name);
  }

  setAttribute(name: string, value: string) {
    this.attrs.set(name, value);
    if (name === 'disabled') this.disabled = true;
    if (name === 'hidden') this.hidden = true;
  }

  removeAttribute(name: string) {
    this.attrs.delete(name);
    if (name === 'disabled') this.disabled = false;
    if (name === 'hidden') this.hidden = false;
  }

  contains(node: unknown): boolean {
    if (node === this) return true;
    return this.children.some((c) => c.contains(node));
  }

  querySelector(selector: string): FocusableElementLike | null {
    if (selector === 'legend') return this.legendChild;
    return null;
  }

  closest(selector: string): FocusableElementLike | null {
    const parts = selector.split(',').map((s) => s.trim());
    let cur: FakeElement | null = this;
    while (cur) {
      for (const part of parts) {
        if (part === 'fieldset[disabled]' && cur.tagName === 'FIELDSET' && cur.disabled) {
          return cur;
        }
        if (part === '[hidden]' && cur.hidden) return cur;
        if (part === '[inert]' && cur.hasAttribute('inert')) return cur;
        if (part === '[aria-hidden="true"]' && cur.getAttribute('aria-hidden') === 'true') {
          return cur;
        }
      }
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(_selector: string): FakeElement[] {
    const out: FakeElement[] = [];
    const visit = (node: FakeElement) => {
      for (const child of node.children) {
        if (
          ['A', 'AREA', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'IFRAME', 'SUMMARY'].includes(
            child.tagName
          ) ||
          child.hasAttribute('tabindex') ||
          child.hasAttribute('contenteditable')
        ) {
          out.push(child);
        }
        visit(child);
      }
    };
    visit(this);
    return out;
  }
}

class FakeDocument implements DocumentLike {
  activeElement: FocusableElementLike | null = null;
  body: {
    style: { overflow: string };
    contains: (node: unknown) => boolean;
  };
  defaultView: {
    getComputedStyle: (el: unknown) => FakeStyle;
  };
  private listeners = new Map<string, Array<(event: unknown) => void>>();

  constructor(initialOverflow = '') {
    const bodyEl = new FakeElement(this, 'BODY');
    this.body = {
      style: { overflow: initialOverflow },
      contains: (node: unknown) => {
        if (!node || typeof node !== 'object') return false;
        return (node as FakeElement).isConnected !== false;
      },
    };
    this.defaultView = {
      getComputedStyle: (el: unknown) => (el as FakeElement).style || {},
    };
    void bodyEl;
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, listener: (event: unknown) => void): void {
    const list = this.listeners.get(type);
    if (!list) return;
    this.listeners.set(
      type,
      list.filter((fn) => fn !== listener)
    );
  }

  dispatchKeyDown(key: string, shiftKey = false) {
    let defaultPrevented = false;
    let propagationStopped = false;
    const event: KeyEventLike = {
      key,
      shiftKey,
      defaultPrevented,
      preventDefault: () => {
        defaultPrevented = true;
        event.defaultPrevented = true;
      },
      stopPropagation: () => {
        propagationStopped = true;
      },
    };
    const list = [...(this.listeners.get('keydown') ?? [])];
    for (const fn of list) {
      fn(event);
      if (propagationStopped) break;
    }
    return { defaultPrevented, propagationStopped };
  }

  dispatchFocusIn(target: FocusableElementLike) {
    const list = [...(this.listeners.get('focusin') ?? [])];
    for (const fn of list) {
      fn({ target });
    }
  }

  listenerCount(type: string): number {
    return (this.listeners.get(type) ?? []).length;
  }
}

describe('DialogLayerManager — nested dialogs & scroll lock', () => {
  it('ref-counts body overflow across overlapping dialogs and restores original value only when last dialog closes', () => {
    const doc = new FakeDocument('auto');
    const manager = new DialogLayerManager(doc);

    const pageTrigger = new FakeElement(doc, 'BUTTON');
    pageTrigger.focus();

    const drawer = new FakeElement(doc, 'ASIDE');
    const drawerBtn = drawer.append(new FakeElement(doc, 'BUTTON'));

    const confirm = new FakeElement(doc, 'DIV');
    const confirmCancel = confirm.append(new FakeElement(doc, 'BUTTON'));

    let drawerClosed = 0;
    let confirmClosed = 0;

    // Open base dialog (TrendDetailModal)
    manager.register({
      id: 'trend-drawer',
      getContainer: () => drawer as unknown as DialogContainerLike,
      onClose: () => {
        drawerClosed += 1;
      },
      closeOnEscape: true,
    });
    assert.equal(doc.body.style.overflow, 'hidden');
    assert.equal(doc.listenerCount('keydown'), 1);
    drawerBtn.focus();

    // Open nested confirmation dialog (ConfirmDialog)
    manager.register({
      id: 'confirm-dialog',
      getContainer: () => confirm as unknown as DialogContainerLike,
      onClose: () => {
        confirmClosed += 1;
      },
      closeOnEscape: true,
    });
    assert.equal(doc.body.style.overflow, 'hidden');
    assert.equal(doc.listenerCount('keydown'), 1, 'should share a single document keydown listener');
    confirmCancel.focus();

    // Escape closes ONLY topmost dialog
    doc.dispatchKeyDown('Escape');
    assert.equal(confirmClosed, 1);
    assert.equal(drawerClosed, 0);

    // Unregister top dialog -> scroll remains locked, focus restores to drawer trigger
    manager.unregister('confirm-dialog');
    assert.equal(doc.body.style.overflow, 'hidden');
    assert.equal(doc.activeElement, drawerBtn);
    assert.equal(manager.isTop('trend-drawer'), true);

    // Escape now closes lower dialog
    doc.dispatchKeyDown('Escape');
    assert.equal(drawerClosed, 1);

    // Unregister lower dialog -> overflow restores to 'auto', listeners removed, focus returns to page trigger
    manager.unregister('trend-drawer');
    assert.equal(doc.body.style.overflow, 'auto');
    assert.equal(doc.listenerCount('keydown'), 0);
    assert.equal(doc.listenerCount('focusin'), 0);
    assert.equal(doc.activeElement, pageTrigger);
  });

  it('keeps scroll locked and does not steal focus when a lower dialog unmounts before the top dialog', () => {
    const doc = new FakeDocument('scroll');
    const manager = new DialogLayerManager(doc);

    const drawer = new FakeElement(doc, 'ASIDE');
    drawer.append(new FakeElement(doc, 'BUTTON'));

    const confirm = new FakeElement(doc, 'DIV');
    const confirmBtn = confirm.append(new FakeElement(doc, 'BUTTON'));

    manager.register({
      id: 'drawer',
      getContainer: () => drawer as unknown as DialogContainerLike,
      onClose: () => {},
      closeOnEscape: true,
    });
    manager.register({
      id: 'confirm',
      getContainer: () => confirm as unknown as DialogContainerLike,
      onClose: () => {},
      closeOnEscape: true,
    });
    confirmBtn.focus();

    // Lower dialog unmounts unexpectedly while confirm dialog is still open
    manager.unregister('drawer');
    assert.equal(doc.body.style.overflow, 'hidden');
    assert.equal(doc.activeElement, confirmBtn);
    assert.equal(manager.isTop('confirm'), true);

    // Closing confirm dialog finally unlocks scrolling
    manager.unregister('confirm');
    assert.equal(doc.body.style.overflow, 'scroll');
  });

  it('swallows Escape when top dialog has closeOnEscape=false (e.g. ConfirmDialog loading) without tearing down layer or leaking to drawer underneath', () => {
    const doc = new FakeDocument('');
    const manager = new DialogLayerManager(doc);

    const drawer = new FakeElement(doc, 'ASIDE');
    const drawerBtn = drawer.append(new FakeElement(doc, 'BUTTON'));
    const confirm = new FakeElement(doc, 'DIV');
    const confirmBtn = confirm.append(new FakeElement(doc, 'BUTTON'));

    let drawerClosed = 0;
    let confirmClosed = 0;

    drawerBtn.focus();
    manager.register({
      id: 'drawer',
      getContainer: () => drawer as unknown as DialogContainerLike,
      onClose: () => {
        drawerClosed += 1;
      },
      closeOnEscape: true,
    });
    manager.register({
      id: 'confirm',
      getContainer: () => confirm as unknown as DialogContainerLike,
      onClose: () => {
        confirmClosed += 1;
      },
      closeOnEscape: true,
    });
    confirmBtn.focus();

    // Transition to loading state via update() instead of unregister/register
    manager.update('confirm', { closeOnEscape: false });

    const res = doc.dispatchKeyDown('Escape');
    assert.equal(res.defaultPrevented, true);
    assert.equal(res.propagationStopped, true);
    assert.equal(confirmClosed, 0);
    assert.equal(drawerClosed, 0);
    assert.equal(doc.body.style.overflow, 'hidden');
    assert.equal(manager.size, 2);

    // When loading finishes, Escape closes confirm again and restores focus to drawerBtn
    manager.update('confirm', { closeOnEscape: true });
    doc.dispatchKeyDown('Escape');
    assert.equal(confirmClosed, 1);
    assert.equal(drawerClosed, 0);
    manager.unregister('confirm');
    assert.equal(doc.activeElement, drawerBtn);
  });

  it('falls back to lower dialog first focusable control if the top dialog trigger was removed or disabled', () => {
    const doc = new FakeDocument('');
    const manager = new DialogLayerManager(doc);

    const drawer = new FakeElement(doc, 'ASIDE');
    const closeBtn = drawer.append(new FakeElement(doc, 'BUTTON'));
    const triggerBtn = drawer.append(new FakeElement(doc, 'BUTTON'));

    const confirm = new FakeElement(doc, 'DIV');
    confirm.append(new FakeElement(doc, 'BUTTON'));

    manager.register({
      id: 'drawer',
      getContainer: () => drawer as unknown as DialogContainerLike,
      onClose: () => {},
      closeOnEscape: true,
    });
    triggerBtn.focus();

    manager.register({
      id: 'confirm',
      getContainer: () => confirm as unknown as DialogContainerLike,
      onClose: () => {},
      closeOnEscape: true,
    });

    // Trigger inside drawer becomes disabled while confirm dialog is open
    triggerBtn.disabled = true;

    manager.unregister('confirm');
    assert.equal(doc.activeElement, closeBtn);
  });

  it('pulls stray focus back into the topmost dialog on focusin', () => {
    const doc = new FakeDocument('');
    const manager = new DialogLayerManager(doc);

    const backgroundBtn = new FakeElement(doc, 'BUTTON');
    const confirm = new FakeElement(doc, 'DIV');
    const firstBtn = confirm.append(new FakeElement(doc, 'BUTTON'));

    manager.register({
      id: 'confirm',
      getContainer: () => confirm as unknown as DialogContainerLike,
      onClose: () => {},
      closeOnEscape: true,
    });

    doc.dispatchFocusIn(backgroundBtn);
    assert.equal(doc.activeElement, firstBtn);
  });
});

describe('getFocusableElements & dynamic Tab trap', () => {
  it('excludes dynamically disabled, hidden, inert, aria-hidden, display:none, visibility:hidden, and disabled-fieldset controls while keeping first legend controls and newly added controls', () => {
    const doc = new FakeDocument('');
    const dialog = new FakeElement(doc, 'DIV');

    const closeBtn = dialog.append(new FakeElement(doc, 'BUTTON'));
    const dynamicBtn = dialog.append(new FakeElement(doc, 'BUTTON'));
    const hiddenBtn = dialog.append(new FakeElement(doc, 'BUTTON', { hidden: true }));
    const displayNoneWrap = dialog.append(
      new FakeElement(doc, 'DIV', { style: { display: 'none' } })
    );
    displayNoneWrap.append(new FakeElement(doc, 'BUTTON'));

    const visHiddenBtn = dialog.append(
      new FakeElement(doc, 'BUTTON', { style: { visibility: 'hidden' } })
    );
    const inertWrap = dialog.append(
      new FakeElement(doc, 'DIV', { attrs: { inert: '' } })
    );
    inertWrap.append(new FakeElement(doc, 'BUTTON'));

    const ariaHiddenWrap = dialog.append(
      new FakeElement(doc, 'DIV', { attrs: { 'aria-hidden': 'true' } })
    );
    ariaHiddenWrap.append(new FakeElement(doc, 'BUTTON'));

    const negTabBtn = dialog.append(
      new FakeElement(doc, 'BUTTON', { attrs: { tabindex: '-1' } })
    );

    const ceFalse = dialog.append(
      new FakeElement(doc, 'DIV', { attrs: { contenteditable: 'false' } })
    );

    const disabledFieldset = dialog.append(
      new FakeElement(doc, 'FIELDSET', { disabled: true })
    );
    const legend = disabledFieldset.append(new FakeElement(doc, 'LEGEND'));
    const legendBtn = legend.append(new FakeElement(doc, 'BUTTON'));
    disabledFieldset.append(new FakeElement(doc, 'INPUT'));

    const manager = new DialogLayerManager(doc);
    manager.register({
      id: 'dynamic-dialog',
      getContainer: () => dialog as unknown as DialogContainerLike,
      onClose: () => {},
      closeOnEscape: true,
    });

    const initial = getFocusableElements(dialog as unknown as DialogContainerLike, doc);
    assert.deepEqual(initial, [closeBtn, dynamicBtn, legendBtn]);
    assert.equal(initial.includes(hiddenBtn), false);
    assert.equal(initial.includes(visHiddenBtn), false);
    assert.equal(initial.includes(negTabBtn), false);
    assert.equal(initial.includes(ceFalse), false);

    // Disable dynamicBtn and add a new button while dialog is already open
    dynamicBtn.disabled = true;
    const newlyAddedBtn = dialog.append(new FakeElement(doc, 'BUTTON'));

    const updated = getFocusableElements(dialog as unknown as DialogContainerLike, doc);
    assert.deepEqual(updated, [closeBtn, legendBtn, newlyAddedBtn]);

    // Tab cycling from last wraps to first; Shift+Tab from first wraps to last
    newlyAddedBtn.focus();
    doc.dispatchKeyDown('Tab', false);
    assert.equal(doc.activeElement, closeBtn);

    doc.dispatchKeyDown('Tab', true);
    assert.equal(doc.activeElement, newlyAddedBtn);

    // If active element becomes disabled, ensureFocusInsideTop recovers focus inside the dialog
    newlyAddedBtn.disabled = true;
    manager.ensureFocusInsideTop('dynamic-dialog');
    assert.equal(doc.activeElement, closeBtn);

    // If the currently focused control is removed from DOM, focus recovers cleanly
    dialog.removeChild(closeBtn);
    manager.ensureFocusInsideTop('dynamic-dialog');
    assert.equal(doc.activeElement, legendBtn);
  });

  it('keeps Tab trapped solely inside the topmost dialog when stacked over another dialog', () => {
    const doc = new FakeDocument('');
    const manager = new DialogLayerManager(doc);

    const drawer = new FakeElement(doc, 'ASIDE');
    drawer.append(new FakeElement(doc, 'BUTTON'));

    const confirm = new FakeElement(doc, 'DIV');
    const confirmCancel = confirm.append(new FakeElement(doc, 'BUTTON'));
    const confirmOk = confirm.append(new FakeElement(doc, 'BUTTON'));

    manager.register({
      id: 'drawer',
      getContainer: () => drawer as unknown as DialogContainerLike,
      onClose: () => {},
      closeOnEscape: true,
    });
    manager.register({
      id: 'confirm',
      getContainer: () => confirm as unknown as DialogContainerLike,
      onClose: () => {},
      closeOnEscape: true,
    });

    confirmOk.focus();
    doc.dispatchKeyDown('Tab', false);
    assert.equal(doc.activeElement, confirmCancel);

    doc.dispatchKeyDown('Tab', true);
    assert.equal(doc.activeElement, confirmOk);
  });
});
