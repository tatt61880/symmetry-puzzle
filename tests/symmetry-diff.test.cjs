const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const { analyze, marks } = require('../src/symmetry-diff.js');

function cells(...pairs) {
  return pairs.map(([x, y]) => ({ x, y }));
}

describe('対称形のズレ', () => {
  it('対象マスがなければ候補を返さない', () => {
    for (const mode of ['line', 'point', 'special']) {
      assert.deepEqual(analyze(mode, []), { candidates: [], index: -1, score: 0 });
    }
  });

  it('線対称では縦・横・斜め2方向の同率候補をすべて残す', () => {
    const target = cells([1, 1], [3, 2], [4, 1]);
    const { candidates, score } = analyze('line', target);
    assert.equal(score, 1);
    assert.deepEqual(
      candidates.map((c) => c.type),
      ['vertical', 'horizontal', 'diagonal', 'antiDiagonal'],
    );
    assert.deepEqual(marks(candidates[0], target), { occupied: cells([3, 2]), empty: cells([2, 2]), groups: 1 });
    assert.deepEqual(marks(candidates[2], target), { occupied: cells([1, 1]), empty: cells([3, -1]), groups: 1 });
  });

  it('点対称では外接矩形の中心に近い候補を優先し、同率なら前の選択を維持する', () => {
    const target = cells([1, 1], [4, 3], [4, 1]);
    const { candidates, index, score } = analyze('point', target);
    assert.equal(score, 1);
    assert.equal(index, 0);
    assert.equal(candidates.length, 3);
    assert.equal(candidates[0].cx, 2.5);
    assert.equal(candidates[0].cy, 2);
    assert.deepEqual(marks(candidates[0], target), { occupied: cells([4, 1]), empty: cells([1, 3]), groups: 1 });
    const previous = candidates[1].key;
    assert.deepEqual(analyze('point', target.reverse(), previous), { candidates, index: 1, score });
    assert.equal(analyze('point', [...target, { x: 1, y: 3 }], previous).index, 0);
  });

  it('線点対称では軸上のマスを重複させず、4マス中2マスのズレを1組、評価値2とする', () => {
    const target = cells([2, 1], [3, 1], [1, 2], [2, 2]);
    const { candidates, score } = analyze('special', target);
    assert.equal(score, 2);
    assert.equal(candidates[0].type, 'cross');
    const { occupied, empty, groups } = marks(candidates[0], target);
    assert.equal(groups, 1);
    assert.deepEqual(new Set(occupied), new Set(cells([3, 1], [1, 2])));
    assert.deepEqual(new Set(empty), new Set(cells([1, 1], [3, 2])));
  });

  it('線点対称では4マス中3マスが埋まっている組をまとめて強調する', () => {
    const target = cells([1, 1], [1, 5], [5, 5]);
    const { candidates, score } = analyze('special', target);
    assert.equal(score, 1);
    const { occupied, empty, groups } = marks(candidates[0], target);
    assert.equal(groups, 1);
    assert.deepEqual(new Set(occupied), new Set(target));
    assert.deepEqual(empty, cells([5, 1]));
  });

  it('斜め2軸でのみ対称な配置も半マス単位で判定する', () => {
    const target = cells([2, 1], [1, 2]);
    const { candidates, score } = analyze('special', target);
    assert.equal(score, 0);
    assert.equal(candidates.length, 1);
    assert.equal(candidates[0].type, 'diagonalCross');
    assert.deepEqual(marks(candidates[0], target), { occupied: [], empty: [], groups: 0 });
  });
});
