import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * Keeps a scroll container pinned to its bottom while new content arrives,
 * unless the reader has scrolled up. `unseen` counts updates that arrived
 * while scrolled up, for a "new messages" button.
 */
export function useStickToBottom<T extends HTMLElement>(contentKey: unknown) {
  const ref = useRef<T | null>(null);
  const atBottom = useRef(true);
  const [pinned, setPinned] = useState(true);
  const [unseen, setUnseen] = useState(0);

  const onScroll = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    atBottom.current = near;
    setPinned(near);
    if (near) setUnseen(0);
  }, []);

  const scrollToBottom = useCallback((smooth = false) => {
    const el = ref.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    atBottom.current = true;
    setPinned(true);
    setUnseen(0);
  }, []);

  useLayoutEffect(() => {
    if (atBottom.current) scrollToBottom();
    else setUnseen((n) => n + 1);
  }, [contentKey, scrollToBottom]);

  // Stay pinned when the container itself resizes (keyboard opening, drawer resize).
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (atBottom.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return { ref, onScroll, pinned, unseen, scrollToBottom };
}
