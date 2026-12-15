import { useMemo, useState } from 'react';

/**
 * Lightweight fixed-height viewport virtualizer for large commit logs,
 * file trees, and diff lists. Renders all rows directly when item count is
 * within `threshold` so small views preserve native table sizing.
 */
export function VirtualList({
  items = [],
  rowHeight = 44,
  maxHeight = 460,
  overscan = 6,
  threshold = 40,
  renderItem,
  className = ''
}) {
  const [scrollTop, setScrollTop] = useState(0);

  const visibleSlice = useMemo(() => {
    if (items.length <= threshold) {
      return { start: 0, end: items.length, offsetY: 0, totalHeight: null };
    }
    const start = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
    const visibleCount = Math.ceil(maxHeight / rowHeight) + overscan * 2;
    const end = Math.min(items.length, start + visibleCount);
    return {
      start,
      end,
      offsetY: start * rowHeight,
      totalHeight: items.length * rowHeight
    };
  }, [items.length, threshold, scrollTop, rowHeight, overscan, maxHeight]);

  if (items.length <= threshold) {
    return <div className={className}>{items.map((item, idx) => renderItem(item, idx))}</div>;
  }

  return (
    <div
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      style={{ maxHeight, overflowY: 'auto' }}
      className={className}
    >
      <div style={{ height: visibleSlice.totalHeight, position: 'relative' }}>
        <div style={{ transform: `translateY(${visibleSlice.offsetY}px)` }}>
          {items
            .slice(visibleSlice.start, visibleSlice.end)
            .map((item, localIdx) => renderItem(item, visibleSlice.start + localIdx))}
        </div>
      </div>
    </div>
  );
}
