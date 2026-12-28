'use client';

import { useEffect, useRef, useState } from 'react';

// Observe rendered height, including text streamed by nested components.
export function useFollowOutput(active: boolean) {
  const feed = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const [away, setAway] = useState(false);
  function bottom() {
    follow.current = true;
    setAway(false);
    const el = feed.current;
    if (el) el.scrollTop = el.scrollHeight;
  }
  useEffect(() => {
    const el = feed.current;
    const content = el?.firstElementChild;
    if (!active || !el || !content) return;
    let previous = el.scrollTop;
    const scroll = () => {
      const nearEnd = el.scrollHeight - el.clientHeight - el.scrollTop < 24;
      if (el.scrollTop < previous || nearEnd) {
        follow.current = nearEnd;
        setAway(!nearEnd);
      }
      previous = el.scrollTop;
    };
    const resize = new ResizeObserver(() => {
      if (follow.current) {
        el.scrollTop = el.scrollHeight;
        previous = el.scrollTop;
      }
    });
    el.addEventListener('scroll', scroll, { passive: true });
    resize.observe(content);
    resize.observe(el);
    return () => {
      resize.disconnect();
      el.removeEventListener('scroll', scroll);
    };
  }, [active]);
  return { feed, follow, away, setAway, bottom };
}
