import { useEffect, useState, type RefObject } from 'react';

/** Which sides of a sideways-scrolling row have more past them. */
export interface ScrollEdges {
  start: boolean;
  end: boolean;
}

/**
 * Watch a row that may be wider than its box, so that it can say there is more to scroll to.
 *
 * @param ref - The scrolling element. Its children are watched too: one growing can push the last off.
 * @returns The sides with more past them.
 */
export function useScrollEdges(ref: RefObject<HTMLElement | null>): ScrollEdges {
  const [edges, setEdges] = useState<ScrollEdges>({ start: false, end: false });

  useEffect(() => {
    const row = ref.current;
    if (!row || typeof ResizeObserver === 'undefined') return;

    const measure = () => {
      /* A pixel of slack: scroll positions are fractional on some screens. */
      const start = row.scrollLeft > 1;
      const end = row.scrollLeft + row.clientWidth < row.scrollWidth - 1;
      setEdges((was) => (was.start === start && was.end === end ? was : { start, end }));
    };

    const sizes = new ResizeObserver(measure);
    sizes.observe(row);
    for (const child of row.children) sizes.observe(child);
    row.addEventListener('scroll', measure, { passive: true });
    return () => {
      sizes.disconnect();
      row.removeEventListener('scroll', measure);
    };
  }, [ref]);

  return edges;
}
