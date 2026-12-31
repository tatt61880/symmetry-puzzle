(function () {
  'use strict';

  // 対称な2マスの組から軸や中心を逆算する。軸上・中心上のマスは自分自身と組にする。
  function add(counts, key, n) {
    counts.set(key, (counts.get(key) ?? 0) + n);
  }

  function countLines(cells, mx, my, consider) {
    const vertical = new Map();
    const horizontal = new Map();
    const diagonal = new Map();
    const antiDiagonal = new Map();
    for (let i = 0; i < cells.length; i++) {
      const a = cells[i];
      for (let j = 0; j <= i; j++) {
        const b = cells[j];
        const n = i === j ? 1 : 2;
        if (a.y === b.y) add(vertical, a.x + b.x, n);
        if (a.x === b.x) add(horizontal, a.y + b.y, n);
        if (a.x + a.y === b.x + b.y) add(diagonal, a.y - b.x, n);
        if (a.x - a.y === b.x - b.y) add(antiDiagonal, a.y + b.x, n);
      }
    }

    // 軸を表す点は、外接矩形の中心から軸に下ろした垂線の足とする。
    for (const [x, n] of vertical) consider(n, 'vertical', x, x / 2, my);
    for (const [y, n] of horizontal) consider(n, 'horizontal', y, mx, y / 2);
    for (const [d, n] of diagonal) consider(n, 'diagonal', d, (mx + my - d) / 2, (mx + my + d) / 2);
    for (const [d, n] of antiDiagonal) consider(n, 'antiDiagonal', d, (mx - my + d) / 2, (my - mx + d) / 2);
  }

  function countCenters(cells, maxX, maxY, special, consider) {
    // マスの間も候補になるので、中心を2倍した整数座標で集計する。
    const stride = 2 * maxX + 1;
    const straight = new Uint32Array(stride * (2 * maxY + 1));
    const slanted = special ? new Uint32Array(straight.length) : null;
    const rows = [];
    if (special) {
      for (const { x, y } of cells) (rows[y] ??= new Uint8Array(maxX + 1))[x] = 1;
    }
    for (let i = 0; i < cells.length; i++) {
      const a = cells[i];
      for (let j = 0; j <= i; j++) {
        const b = cells[j];
        const sx = a.x + b.x;
        const sy = a.y + b.y;
        const key = sy * stride + sx;
        const n = i === j ? 1 : 2;
        if (!special) {
          straight[key] += n;
          continue;
        }
        // 線点対称は4マス中 k マスが埋まっていれば、ズレを min(k, 4-k) とする。
        // 3・4マスなら向かい合う1・2組を加点。2マスだけの対角の組は加点しない。
        // 軸上の組では鏡映先が組の中にあるため、2マスでそろう。
        if (rows[a.y][b.x] || rows[b.y][a.x]) straight[key] += n;
        if ((sx + sy) % 2 !== 0) continue;
        const d = (sx - sy) / 2;
        if (rows[a.x - d]?.[a.y + d] || rows[b.x - d]?.[b.y + d]) slanted[key] += n;
      }
    }
    function collect(type, counts) {
      for (let key = 0; key < counts.length; key++) {
        const n = counts[key];
        if (!n) continue;
        const sx = key % stride;
        const sy = (key - sx) / stride;
        consider(n, type, `${sx},${sy}`, sx / 2, sy / 2);
      }
    }
    collect(special ? 'cross' : 'point', straight);
    if (special) collect('diagonalCross', slanted);
  }

  function analyze(mode, cells, previousKey) {
    if (!cells.length) return { candidates: [], index: -1, score: 0 };
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const { x, y } of cells) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    const mx = (minX + maxX) / 2;
    const my = (minY + maxY) / 2;
    const candidates = [];
    let best = 0;
    function consider(n, type, id, cx, cy) {
      if (n < best) return;
      if (n > best) {
        candidates.length = 0;
        best = n;
      }
      candidates.push({ key: `${type}:${id}`, type, cx, cy });
    }

    if (mode === 'line') countLines(cells, mx, my, consider);
    else countCenters(cells, maxX, maxY, mode === 'special', consider);
    const distance = ({ cx, cy }) => (cx - mx) ** 2 + (cy - my) ** 2;
    // 同距離なら軸の種類ごとに、上から下、左から右の順で固定する。
    const types = ['vertical', 'horizontal', 'diagonal', 'antiDiagonal', 'point', 'cross', 'diagonalCross'];
    candidates.sort((a, b) => distance(a) - distance(b) || types.indexOf(a.type) - types.indexOf(b.type) || a.cy - b.cy || a.cx - b.cx);
    const index = Math.max(
      0,
      candidates.findIndex(({ key }) => key === previousKey),
    );
    return { candidates, index, score: cells.length - best };
  }

  function orbit({ type, cx, cy }, x, y) {
    const px = 2 * cx - x;
    const py = 2 * cy - y;
    const points = [[x, y]];
    if (type === 'point' || type === 'cross' || type === 'diagonalCross') points.push([px, py]);
    if (type === 'vertical' || type === 'cross') points.push([px, y]);
    if (type === 'horizontal' || type === 'cross') points.push([x, py]);
    if (type === 'diagonal' || type === 'diagonalCross') points.push([cx - cy + y, cy - cx + x]);
    if (type === 'antiDiagonal' || type === 'diagonalCross') points.push([cx + cy - y, cx + cy - x]);
    return points;
  }

  function marks(candidate, cells) {
    const occupied = [];
    const empty = [];
    let groups = 0;
    const targets = new Set(cells.map(({ x, y }) => `${x},${y}`));
    const seen = new Set();
    for (const cell of cells) {
      if (seen.has(`${cell.x},${cell.y}`)) continue;
      const filled = [];
      const missing = [];
      for (const [x, y] of orbit(candidate, cell.x, cell.y)) {
        const key = `${x},${y}`;
        if (seen.has(key)) continue;
        seen.add(key);
        (targets.has(key) ? filled : missing).push({ x, y });
      }
      if (missing.length) {
        groups++;
        occupied.push(...filled);
        empty.push(...missing);
      }
    }
    return { occupied, empty, groups };
  }

  const symmetryDiff = Object.freeze({ analyze, marks });
  if (typeof window !== 'undefined') {
    window.app = window.app || {};
    window.app.symmetryDiff = symmetryDiff;
  } else {
    module.exports = symmetryDiff;
  }
})();
