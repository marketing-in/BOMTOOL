"use client";

import { useEffect, useRef, useState, type ComponentProps } from "react";
import { BoardIso } from "@/components/viz/board-iso";

/**
 * The small board picture of a BoM card, drawn in the browser when the card comes into view (Phase 85, D-35). Drawn on
 * the server, a list of large boards sent thousands of shapes twice over — as HTML and again as the page's data — and
 * the list waited for all of them. Now the list comes first, and each picture is drawn from its parts as it scrolls in.
 */
export function BoardIsoLazy(props: ComponentProps<typeof BoardIso>) {
  const box = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el || shown) return;
    if (typeof IntersectionObserver === "undefined") {
      setShown(true);
      return;
    }
    const io = new IntersectionObserver((seen) => {
      if (seen.some((e) => e.isIntersecting)) {
        setShown(true);
        io.disconnect();
      }
    }, { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, [shown]);
  if (shown) return <BoardIso {...props} />;
  // The place the picture will take, at the board's own proportions, so nothing moves when it is drawn.
  const ratio = props.height > 0 && props.width > 0 ? Math.min(1, props.height / props.width) : 0.6;
  return <div ref={box} role="img" aria-label={props.label} className={props.className} style={{ width: "100%", aspectRatio: `${1} / ${Math.max(0.35, ratio * 0.9)}` }} />;
}
