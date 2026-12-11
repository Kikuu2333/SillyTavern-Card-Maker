import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { createPortal } from "react-dom";

export interface ContextAction {
  label: string;
  run: () => void;
  disabled?: boolean;
  danger?: boolean;
}
export interface ContextMenuTarget {
  x: number;
  y: number;
  trigger: HTMLElement;
  label: string;
  items: ContextAction[];
}

/** Use on explicit resource surfaces. Preserve native editing and text-selection menus. */
export function contextMenuAnchor(event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>) {
  if ("key" in event && event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
  if ((event.target instanceof Element && event.target.closest("input, textarea, select, a, [contenteditable], [data-native-context]")) ||
      (window.getSelection()?.isCollapsed === false)) return;
  event.preventDefault();
  event.stopPropagation();
  const trigger = event.currentTarget;
  const bounds = trigger.getBoundingClientRect();
  return { trigger, x: "clientX" in event && event.clientX ? event.clientX : bounds.left + 8,
    y: "clientY" in event && event.clientY ? event.clientY : bounds.top + Math.min(bounds.height, 26) };
}

export function ContextMenu({ target, close }: { target: ContextMenuTarget; close: () => void }) {
  const menu = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ x: number; y: number }>();
  const dismiss = (restoreFocus: boolean) => {
    close();
    if (restoreFocus && target.trigger.isConnected) target.trigger.focus({ preventScroll: true });
  };

  useLayoutEffect(() => {
    const element = menu.current!;
    const place = () => {
      const bounds = element.getBoundingClientRect();
      const viewport = document.documentElement;
      setPosition({ x: Math.max(6, Math.min(target.x, viewport.clientWidth - bounds.width - 6)),
        y: Math.max(6, Math.min(target.y, viewport.clientHeight - bounds.height - 6)) });
    };
    place();
    (element.querySelector("button:not(:disabled)") as HTMLElement | null ?? element).focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (!element.contains(event.target as Node)) close();
    };
    const scroll = (event: Event) => { if (!element.contains(event.target as Node)) close(); };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", scroll, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", scroll, true);
    };
  }, [target, close]);

  function navigate(event: KeyboardEvent) {
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      dismiss(true);
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const items = [...menu.current!.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const index = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 :
      (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[index]?.focus();
  }
  return createPortal(<div ref={menu} role="menu" aria-label={target.label} tabIndex={-1}
    className="fixed z-[100] max-h-[calc(100vh-12px)] w-max max-w-[calc(100vw-12px)] overflow-auto rounded-md border border-border bg-panel p-1 text-sm text-text shadow-xl"
    style={{ top: position?.y ?? 6, left: position?.x ?? 6, opacity: position ? 1 : 0 }}
    onKeyDown={navigate} onContextMenu={(event) => event.preventDefault()}>
    {target.items.map((item) => <button key={item.label} type="button" role="menuitem" tabIndex={-1}
      className={"block w-full rounded px-3 py-1.5 text-left hover:bg-panel-2 focus:bg-panel-2 disabled:opacity-45 " +
        (item.danger ? " text-red-500" : "")}
      disabled={item.disabled} onClick={() => { dismiss(true); item.run(); }}>{item.label}</button>)}
  </div>, document.body);
}
