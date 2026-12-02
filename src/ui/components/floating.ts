import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

/**
 * A panel floating over the canvas that the user can move (drag the header),
 * resize (drag the corner) and fold to its header. Position, size and fold
 * state are remembered per panel in this browser (a convenience only: without
 * storage the panel simply opens at its default place). Always kept inside
 * the area it floats over, also when the window gets smaller.
 */
export interface FloatRect {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Saved {
  rect?: FloatRect;
  folded?: boolean;
}

const MIN_W = 240;
const MIN_H = 120;
const read = (key: string): Saved => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "{}") as Saved;
  } catch {
    return {};
  }
};
const write = (key: string, v: Saved) => {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* private mode / storage blocked: not remembered */
  }
};

export function useFloating(id: string) {
  const key = `flowcraft.float.${id}`;
  const ref = useRef<HTMLDivElement>(null);
  const [rect, setRect] = useState<FloatRect | undefined>(() => read(key).rect);
  const [folded, setFolded] = useState<boolean>(() => !!read(key).folded);

  const area = () => {
    const p = ref.current?.offsetParent as HTMLElement | null;
    if (!p) return { w: window.innerWidth, h: window.innerHeight };
    // over the diagram only: not over the properties panel at the right edge
    const props = p.querySelector<HTMLElement>(".bjs-properties:not(.hidden)");
    return { w: p.clientWidth - (props?.offsetWidth ?? 0), h: p.clientHeight };
  };
  const clamp = useCallback((r: FloatRect): FloatRect => {
    const a = area();
    const w = Math.max(MIN_W, Math.min(r.w, a.w - 8));
    const h = Math.max(MIN_H, Math.min(r.h, a.h - 8));
    return { w, h, x: Math.max(4, Math.min(r.x, a.w - w - 4)), y: Math.max(4, Math.min(r.y, a.h - Math.min(h, 40) - 4)) };
  }, []);
  /** where the panel is now (its default CSS place until it is first moved) */
  const current = (): FloatRect => {
    if (rect) return rect;
    const el = ref.current!;
    return { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
  };

  useEffect(() => write(key, { rect, folded }), [key, rect, folded]);
  // keep it inside when the window (or the side panels) shrink
  useEffect(() => {
    if (!rect) return;
    const onResize = () => setRect((r) => (r ? clamp(r) : r));
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [!!rect, clamp]);

  const drag = (mode: "move" | "resize") => (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    if (mode === "move" && (e.target as HTMLElement).closest("button, select, input, a")) return;
    e.preventDefault();
    const start = current();
    const [sx, sy] = [e.clientX, e.clientY];
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - sx;
      const dy = ev.clientY - sy;
      setRect(clamp(mode === "move" ? { ...start, x: start.x + dx, y: start.y + dy } : { ...start, w: start.w + dx, h: start.h + dy }));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.body.classList.remove("fc-dragging");
    };
    document.body.classList.add("fc-dragging");
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  return {
    ref,
    folded,
    toggleFold: () => setFolded((f) => !f),
    /** back to the default place and size */
    reset: () => setRect(undefined),
    style: rect ? { left: rect.x, top: rect.y, width: rect.w, height: folded ? undefined : rect.h, right: "auto", bottom: "auto", maxHeight: "none", maxWidth: "none" } : undefined,
    headProps: { onPointerDown: drag("move"), onDoubleClick: () => setRect(undefined), title: "Ziehen zum Verschieben · Doppelklick: zurück an den Standardplatz" },
    resizeProps: { onPointerDown: drag("resize"), title: "Ziehen zum Ändern der Grösse" },
  };
}
