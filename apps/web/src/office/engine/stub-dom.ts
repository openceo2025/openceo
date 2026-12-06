/**
 * The smallest document the office can be mounted into.
 *
 * The office takes its `document` as a parameter, so a test can drive the same
 * handle a player drives without a browser, a canvas, or a WebGL context. What
 * that buys is that every rule about movement, doors, conversation and the
 * menu is checked by an ordinary offline test (INV-018).
 *
 * It is deliberately not a browser. It implements what the office calls and
 * nothing else, so a passing test still says nothing about layout, paint, or
 * gesture handling on a real device.
 */

import type { StyleLike } from "./office.ts";

export interface StubElement {
  tagName: string;
  className: string;
  textContent: string;
  hidden: boolean;
  disabled: boolean;
  width: number;
  height: number;
  children: StubElement[];
  attributes: Record<string, string>;
  style: StyleLike & { [name: string]: unknown };
  classList: {
    names: Set<string>;
    add(name: string): void;
    remove(name: string): void;
    contains(name: string): boolean;
    toggle(name: string, on?: boolean): void;
  };
  append(...nodes: StubElement[]): void;
  replaceChildren(...nodes: StubElement[]): void;
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
  addEventListener(type: string, handler: (event: unknown) => void): void;
  removeEventListener(type: string, handler: (event: unknown) => void): void;
  focus(): void;
  click(): void;
  getBoundingClientRect(): {
    left: number;
    top: number;
    width: number;
    height: number;
  };
  getContext(kind: string): null;
  /** Fires a listener the office registered, the way a browser would. */
  dispatch(type: string, event?: Record<string, unknown>): void;
  /** Every element under this one, in the order they were appended. */
  descendants(): StubElement[];
}

export function stubElement(tag = "div"): StubElement {
  const listeners = new Map<string, ((event: unknown) => void)[]>();
  const element: StubElement = {
    tagName: tag.toUpperCase(),
    className: "",
    textContent: "",
    hidden: false,
    disabled: false,
    width: 0,
    height: 0,
    children: [],
    attributes: {},
    style: {
      left: "",
      top: "",
      display: "",
      width: "",
      height: "",
      backgroundImage: "",
      backgroundSize: "",
      backgroundPosition: "",
      setProperty(this: Record<string, unknown>, name: string, value: string) {
        this[name] = value;
      },
    },
    classList: {
      names: new Set<string>(),
      add(name) {
        this.names.add(name);
      },
      remove(name) {
        this.names.delete(name);
      },
      contains(name) {
        return this.names.has(name);
      },
      toggle(name, on) {
        if (on ?? !this.names.has(name)) this.names.add(name);
        else this.names.delete(name);
      },
    },
    append(...nodes) {
      element.children.push(...nodes);
    },
    replaceChildren(...nodes) {
      element.children = nodes;
    },
    setAttribute(name, value) {
      element.attributes[name] = value;
    },
    getAttribute(name) {
      return element.attributes[name] ?? null;
    },
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type)?.push(handler);
    },
    removeEventListener(type, handler) {
      const found = listeners.get(type);
      if (found)
        listeners.set(
          type,
          found.filter((one) => one !== handler),
        );
    },
    focus() {},
    click() {
      element.dispatch("click");
    },
    getBoundingClientRect() {
      // Square, because the office is: the stage is a 1:1 box at every size.
      // 320 wide, so one tile of the 20-tile room is 16 pixels on the page.
      return { left: 0, top: 0, width: 320, height: 320 };
    },
    getContext() {
      // No canvas. The office falls back to drawing rectangles, and a test
      // that needed a real context would need a browser to prove anything.
      return null;
    },
    dispatch(type, event = {}) {
      for (const handler of listeners.get(type) ?? []) {
        handler({ preventDefault() {}, target: element, ...event });
      }
    },
    descendants() {
      return element.children.flatMap((child) => [
        child,
        ...child.descendants(),
      ]);
    },
  };
  return element;
}

export interface StubWindow {
  addEventListener(type: string, handler: (event: unknown) => void): void;
  removeEventListener(type: string, handler: (event: unknown) => void): void;
  matchMedia(): { matches: boolean };
  /** Fires a window listener, the way a key press would. */
  send(type: string, event?: Record<string, unknown>): void;
}

export function stubWindow(): StubWindow {
  const listeners = new Map<string, ((event: unknown) => void)[]>();
  return {
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type)?.push(handler);
    },
    removeEventListener(type, handler) {
      const found = listeners.get(type);
      if (found)
        listeners.set(
          type,
          found.filter((one) => one !== handler),
        );
    },
    matchMedia() {
      return { matches: false };
    },
    send(type, event = {}) {
      for (const handler of listeners.get(type) ?? []) {
        handler({ preventDefault() {}, ...event });
      }
    },
  };
}

export function stubDocument(): { createElement(tag: string): StubElement } {
  return { createElement: (tag: string) => stubElement(tag) };
}
