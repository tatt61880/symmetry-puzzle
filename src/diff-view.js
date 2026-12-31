(function () {
  'use strict';

  const app = window.app;

  // 盤面の描き直しは行わず、現在表示している盤面にだけ重ねます。
  app.createDiffView = function () {
    const { controls, toggle, next, count, position } = app.elems.diff;
    let visible = false;
    let previousKey;
    let board;
    let cells;
    let result;

    app.common.showElem(controls);
    toggle.addEventListener('click', () => {
      visible = !visible;
      toggle.setAttribute('aria-pressed', String(visible));
      refresh();
    });
    next.addEventListener('click', () => {
      if (!visible || result.candidates.length < 2) return;
      result.index = (result.index + 1) % result.candidates.length;
      render();
    });

    function reset() {
      previousKey = undefined;
    }

    function draw(svg, level, layout) {
      board = { svg, level, layout };
      if (visible) refresh();
      else svg.querySelector('.diff-overlay')?.remove();
    }

    function refresh() {
      if (!board) return;
      if (!visible) {
        board.svg.querySelector('.diff-overlay')?.remove();
        app.common.hideElem(next);
        setCount('', '');
        return;
      }

      const { level } = board;
      cells = [];
      for (let y = 1; y <= level.getH(); y++) {
        for (let x = 1; x <= level.getW(); x++) {
          if (app.states.isTarget(level.getState(x, y))) cells.push({ x, y });
        }
      }
      result = app.symmetryDiff.analyze(app.Level.getCheckModeStr(level.getCheckMode()), cells, previousKey);
      render();
    }

    function setCount(ja, en) {
      count.dataset.ja = ja;
      count.dataset.en = en;
      app.common.applyLang(count, app.savedata.getLang());
    }

    function render() {
      const { svg, level, layout } = board;
      svg.querySelector('.diff-overlay')?.remove();
      const { candidates, index } = result;
      if (candidates.length > 1) {
        position.textContent = `${index + 1}/${candidates.length}`;
        app.common.showElem(next);
      } else {
        app.common.hideElem(next);
      }
      const candidate = candidates[index];
      if (!candidate) {
        reset();
        setCount('対象なし', 'No targets');
        return;
      }
      previousKey = candidate.key;

      const { groups, occupied, empty } = app.symmetryDiff.marks(candidate, cells);
      const w = level.getW();
      const h = level.getH();
      const inside = empty.filter(({ x, y }) => x >= 1 && x <= w && y >= 1 && y <= h);
      const outside = empty.length - inside.length;
      setCount(
        `ズレ ${groups}組${outside ? `（盤外${outside}）` : ''}`,
        `${groups} gap${groups === 1 ? '' : 's'}${outside ? ` (${outside} outside)` : ''}`,
      );

      // 盤面座標は1始まり。最外周の壁を除いた領域に描画を限定します。
      const { frameSizeW, frameSizeH, blockSize } = layout;
      const overlay = app.svg.createSvg();
      overlay.classList.add('diff-overlay');
      overlay.setAttribute('aria-hidden', 'true');
      overlay.setAttribute('pointer-events', 'none');
      overlay.setAttribute('overflow', 'hidden');
      overlay.setAttribute('x', frameSizeW + blockSize);
      overlay.setAttribute('y', frameSizeH + blockSize);
      overlay.setAttribute('width', w * blockSize);
      overlay.setAttribute('height', h * blockSize);
      overlay.setAttribute('viewBox', `0.5 0.5 ${w} ${h}`);
      drawMarks(overlay, occupied, false);
      drawMarks(overlay, inside, true);
      drawGuide(overlay, candidate, Math.max(w, h));
      svg.querySelector('.group-frame').before(overlay);
    }

    return { draw, reset };
  };

  function drawMarks(overlay, cells, missing) {
    if (!cells.length) return;
    const d = cells.map(({ x, y }) => `M${x - 0.375} ${y - 0.375}h.75v.75h-.75Z`).join('');
    const path = app.svg.createPath({ d, fill: missing ? '#bdeaff66' : '#d21243df' });
    path.setAttribute('stroke', missing ? '#075cb8' : 'white');
    path.setAttribute('stroke-width', missing ? 0.14 : 0.09);
    path.setAttribute('stroke-linejoin', 'round');
    if (missing) path.setAttribute('stroke-dasharray', '0.24 0.135');
    overlay.appendChild(path);
  }

  function drawGuide(overlay, { type, cx, cy }, size) {
    function line(dx, dy) {
      const ends = { x1: cx - dx, y1: cy - dy, x2: cx + dx, y2: cy + dy };
      overlay.appendChild(app.svg.createLine(1, { ...ends, stroke: 'white', strokeWidth: 0.16, strokeOpacity: 0.82 }));
      const axis = app.svg.createLine(1, { ...ends, stroke: '#006052', strokeWidth: 0.09 });
      axis.setAttribute('stroke-dasharray', '0.4 0.18');
      overlay.appendChild(axis);
    }

    if (type === 'vertical' || type === 'cross') line(0, size);
    if (type === 'horizontal' || type === 'cross') line(size, 0);
    if (type === 'diagonal' || type === 'diagonalCross') line(size, size);
    if (type === 'antiDiagonal' || type === 'diagonalCross') line(size, -size);
    if (type === 'point' || type === 'cross' || type === 'diagonalCross') {
      overlay.appendChild(app.svg.createCircle(1, { cx, cy, r: 0.32, stroke: 'white', strokeWidth: 0.08, fill: '#006052' }));
      overlay.appendChild(app.svg.createCircle(1, { cx, cy, r: 0.14, fill: 'white' }));
    }
  }
})();
