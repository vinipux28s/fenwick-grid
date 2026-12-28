import { createElement as h, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { useVirtualizer } from '@tanstack/react-virtual';
import { List, useDynamicRowHeight } from 'react-window';
import { Virtuoso } from 'react-virtuoso';
import { VirtualGrid as Candidate } from '../../packages/core/src/grid.ts';
import { VirtualGrid as Baseline } from './dist/0.1.6/grid.ts';

const { document } = globalThis;
const port = { height: 600, width: 800, overflow: 'auto', overflowAnchor: 'none' };
const estimate = () => 40;
const label = i => 'Record ' + i;
let variable;
const height = i => variable ? [32, 48, 36, 44, 56, 32, 40, 32][i % 8] : 40;

function item(i, style, ref, key) {
  return h('div', {
    key, ref, 'data-index': i, 'data-record': i, style: { ...style, height: height(i) }
  }, label(i));
}

function TanStack({ count }) {
  const ref = useRef(null);
  const list = useVirtualizer({
    count, getScrollElement: () => ref.current, estimateSize: estimate, overscan: 6
  });
  return h('div', { ref, style: port },
    h('div', { style: { height: list.getTotalSize(), position: 'relative' } },
      list.getVirtualItems().map(row => item(row.index, {
        position: 'absolute', top: 0, width: '100%', transform: 'translateY(' + row.start + 'px)'
      }, variable ? list.measureElement : undefined, row.key))));
}

function WindowRow({ index, style, ariaAttributes }) {
  return h('div', { style, ...ariaAttributes }, item(index));
}

function WindowList({ count }) {
  const dynamic = useDynamicRowHeight({ defaultRowHeight: 40 });
  return h(List, {
    rowCount: count, rowHeight: variable ? dynamic : 40, rowComponent: WindowRow,
    rowProps: {}, overscanCount: 6, style: port
  });
}

function VirtuosoList({ count }) {
  return h(Virtuoso, {
    totalCount: count, style: port, increaseViewportBy: 240,
    ...(variable ? { defaultItemHeight: 40 } : { fixedItemHeight: 40 }),
    itemContent: i => item(i)
  });
}

const components = { tanstack: TanStack, window: WindowList, virtuoso: VirtuosoList };
const grids = { '0.1.6': Baseline, candidate: Candidate };
const frame = () => new Promise(resolve => globalThis.requestAnimationFrame(resolve));
let scroller;

globalThis.mount = async ({ name, count, dynamic }) => {
  variable = dynamic;
  const container = document.getElementById('host');
  if (Object.hasOwn(grids, name)) {
    const grid = new grids[name]({
      container, rowCount: count, columns: [{ id: 'value', header: 'Value', width: '1fr' }],
      estimatedRowHeight: 40, minRowHeight: dynamic ? 32 : 40, overscan: 6,
      renderCell(cell, i) {
        cell.dataset.record = String(i);
        cell.style.height = height(i) + 'px';
        cell.textContent = label(i);
      }
    });
    scroller = grid.viewport;
  } else {
    createRoot(container).render(h(components[name], { count }));
  }
  for (let i = 0; i < 10; i++) await frame();
  scroller ??= container.firstElementChild;
  if (scroller.clientHeight !== 600 || scroller.clientWidth !== 800 || scroller.scrollHeight <= 600) {
    throw Error('Invalid scroll container for ' + name);
  }
  const initial = inspect();
  if (!initial.full || initial.first !== 0) throw Error('Invalid initial range ' + JSON.stringify(initial));
};

// Read geometry only in a separate replay, outside the timed scroll.
function inspect() {
  const top = scroller.getBoundingClientRect().top;
  const nodes = scroller.querySelectorAll('[data-record]');
  const visible = [];
  for (const el of nodes) {
    const box = el.getBoundingClientRect();
    if (box.height && box.bottom > top && box.top < top + 600) {
      const i = Number(el.dataset.record);
      if (el.textContent !== label(i) || box.height !== height(i)) throw Error('Incorrect row ' + i);
      visible.push({ i, start: box.top - top, end: box.bottom - top });
    }
  }
  visible.sort((a, b) => a.start - b.start);
  const first = visible[0]?.i;
  const last = visible.at(-1)?.i;
  const full = visible[0]?.start <= 0 && visible.at(-1)?.end >= 600 &&
    visible.every((row, k) => !k || (row.i === first + k && row.start === visible[k - 1].end));
  const gap = !visible.length || visible[0].start > 0 || visible.at(-1).end < 600 ||
    visible.some((row, k) => k && row.start > visible[k - 1].end);
  const overlap = visible.some((row, k) => k && row.start < visible[k - 1].end);
  return { first, last, full, gap, overlap, nodes: nodes.length };
}

globalThis.scrollTrace = async ({ start, steps, check }) => {
  let previous = await frame();
  const intervals = [];
  const samples = [];
  for (let i = 1; i <= steps; i++) {
    scroller.scrollTop = start + i * 120;
    const time = await frame();
    intervals.push(time - previous);
    previous = time;
    if (check) samples.push(inspect());
  }
  for (let i = 0; i < 3; i++) await frame();
  return { intervals, samples };
};

globalThis.endpoint = async bottom => {
  if (bottom) scroller.scrollTop = scroller.scrollHeight;
  for (let i = 0; i < 12; i++) await frame();
  return { ...inspect(), offset: scroller.scrollTop, extent: scroller.scrollHeight };
};
