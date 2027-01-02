const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { describe, test } = require('node:test');

const root = path.join(__dirname, '..');
const chrome =
  process.env.CHROME_BIN ||
  {
    win32: path.join(process.env.ProgramFiles || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'),
    darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  }[process.platform] ||
  'google-chrome';

async function runInChrome(t, scenario, level = { id: 1 }) {
  const server = http.createServer(async (req, res) => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:");
    const { pathname } = new URL(req.url, 'http://localhost');
    if (req.method === 'POST' && pathname === '/result') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
      }
      res.writeHead(204).end();
      server.emit('result', body);
      return;
    }
    if (pathname === '/test') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      if (scenario === 'storage') {
        res.end('<!doctype html><body><script src="/tests/storage.js"></script>');
        return;
      }
      const query = new URLSearchParams({ mode: 'line', ...level }).toString().replaceAll('&', '&amp;');
      res.end(
        `<!doctype html><iframe style="width:900px;height:900px" src="/index.html?${query}"></iframe><script src="/tests/completion.js"></script>`,
      );
      return;
    }
    if (!/^\/(?:index\.html|tests\/(?:completion|storage)\.js|(?:src|css|images|fonts)\/[\w./-]+)$/.test(pathname)) {
      res.writeHead(404).end();
      return;
    }
    try {
      const file = await fs.readFile(path.join(root, pathname));
      const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml' };
      res.setHeader('Content-Type', types[path.extname(pathname)] || 'application/octet-stream');
      res.end(file);
    } catch {
      res.writeHead(404).end();
    }
  });
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'symmetry-puzzle-test-'));
  t.after(() => fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/test?${scenario}`;
  const child = spawn(
    chrome,
    [
      '--headless',
      ...(scenario === 'zoom' ? ['--touch-events=enabled'] : []),
      '--no-first-run',
      '--disable-background-networking',
      '--proxy-server=http://127.0.0.1:9',
      '--proxy-bypass-list=127.0.0.1',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--window-size=1200,1000',
      `--user-data-dir=${profile}`,
      url,
    ],
    { stdio: 'ignore', windowsHide: true },
  );
  const closed = new Promise((resolve) => child.once('close', resolve));
  try {
    const [body] = await Promise.race([
      once(server, 'result', { signal: AbortSignal.timeout(30000) }),
      once(child, 'exit').then(([code]) => {
        throw new Error(`Chrome exited before reporting a result (${code})`);
      }),
    ]);
    const result = JSON.parse(body);
    if (result.error) {
      throw new Error(result.error);
    }
    return result;
  } finally {
    child.kill();
    await closed;
    server.close();
    server.closeAllConnections();
  }
}

describe('UI', () => {
  test('クリア数に応じてタイトルの青キャラの出現率とブロックの最大長が変わり、左端の外から入ること', async (t) => {
    const { empty, counts, outside, pointCount, cleared } = await runInChrome(t, 'title-characters', { mode: 'point', id: 1 });
    assert.ok(empty && outside && cleared);
    assert.deepEqual(counts, [1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6]);
    assert.equal(pointCount, 10);
  });

  test('ヘルプの言語に合わせて動画・配信の案内を表示し、閉じると同じタブに戻ること', async (t) => {
    const { result, creditsOpened, returnedToHelp } = await runInChrome(t, 'streaming');
    const [ja, en] = result;
    assert.equal(ja.share, 'このアプリをSNSでシェア');
    assert.equal(en.share, 'Share this app');
    assert.match(ja.text, /収益化を含めて自由です/);
    assert.match(en.text, /monetize this content/);
    for (const { url, returned } of result) {
      assert.equal(url, 'https://tatt61880.github.io/symmetry-puzzle/');
      assert.ok(returned);
    }
    assert.ok(creditsOpened && returnedToHelp);
  });

  describe('クリア後の画面動作と記録の保存', { concurrency: 2 }, () => {
    test('ズレ表示で同率候補を切り替え、再生位置に追従して表示を更新できること', async (t) => {
      const result = await runInChrome(t, 'diff', { id: 1, diff: '', r: '1121' });
      assert.deepEqual(result, { off: true, switched: true, unchanged: true, retained: true, solved: true, reset: true, hidden: true });
    });

    test('完成後のリサイズで保存・クリア音・紙吹雪を繰り返さないこと', async (t) => {
      const { before, after } = await runInChrome(t, 'resize');
      assert.ok(before.save > 0);
      assert.equal(before.sound, 1);
      assert.equal(before.confetti, 1);
      assert.deepEqual(after, before);
    });

    test('クリア直後にリトライしても手数と形状の記録が残ること', async (t) => {
      const { restarted, steps, shapes } = await runInChrome(t, 'retry');
      assert.equal(restarted, true);
      assert.deepEqual({ steps, shapes }, { steps: '1121', shapes: { '0#-##-0#': '1121' } });
    });

    test('完成形の復元では直前の操作にかかわらず最後の一手の向きに動くこと', async (t) => {
      const { right, down, restored, moving, completed } = await runInChrome(t, 'restore-shape');
      assert.ok(completed);
      assert.ok(moving > 0);
      assert.notEqual(right, down);
      assert.equal(restored, right);
    });

    test('クリア記録の保存に失敗しても通知が表示され、次のレベルへ進めること', async (t) => {
      const result = await runInChrome(t, 'save-failure');
      assert.deepEqual(result, { saveAttempts: 1, completed: true, score: null, levelId: 2, warningHidden: true });
    });

    test('復元後に連番モードの表示を更新し、Escで閉じた後は読込中のファイルを無視すること', async (t) => {
      const result = await runInChrome(t, 'records');
      assert.deepEqual(result, { unlocked: true, toggled: true, locked: true, closed: true, hidden: true });
    });

    test('MetaキーとCtrlキー、ダイアログ、リトライによる入力の制御', async (t) => {
      const result = await runInChrome(t, 'input');
      assert.deepEqual(result, { ignored: true, stopped: true, restarted: true, unchanged: true });
    });

    test('未解放でも連番のURLからタイトルに戻ったら連番モードを維持すること', async (t) => {
      const result = await runInChrome(t, 'sequence', { num: 1 });
      assert.deepEqual(result, { home: true, refreshed: true, normal: true });
    });

    for (const [name, level] of [
      ['連番モードのQR面', { num: 0, auto: '' }],
      ['通常モードの最終面', { id: 50, auto: '' }],
      ['自作面', { w: 6, h: 3, s: '00001-s0011-0002', auto: '' }],
      ['共有手順', { id: 1, r: '1121' }],
    ]) {
      test(`${name}でクリア後に自動停止し、再生ボタンで最初から再生できること`, async (t) => {
        const result = await runInChrome(t, 'auto-restart', level);
        assert.deepEqual(result, { completed: true, restarted: true, playing: true });
      });
    }

    test('別の指が画面に触れていても移動、取り消し、やり直し、レベル移動ができること', async (t) => {
      const result = await runInChrome(t, 'pointer');
      assert.deepEqual(result, { ignored: true, moved: true, held: true, undone: true, redone: true, next: 2 });
    });

    test('長押しで繰り返し操作できるボタンは1本指の画面移動を防ぎ、ピンチ操作を許可する設定になっていること', async (t) => {
      const invalidButtons = await runInChrome(t, 'repeat');
      assert.deepEqual(invalidButtons, []);
    });

    test('ヘルプを閉じた後も拡大・縮小でき、ピンチや拡大中の画面移動でマスを変更しないこと', async (t) => {
      const result = await runInChrome(t, 'zoom');
      assert.deepEqual(result, {
        normal: true,
        help: true,
        dialogs: true,
        pan: true,
        unpainted: true,
        tap: true,
        restored: true,
        pinch: true,
        drag: true,
      });
    });

    test('無効なサウンドボタンにはホバー・押下の効果がなく、理由を表示すること', async (t) => {
      const result = await runInChrome(t, 'sound');
      assert.deepEqual(result, { enabled: true, disabled: true, tooltip: true });
    });

    test('共有手順に不正な文字があるときは再生せず、文字の位置を知らせること', async (t) => {
      const result = await runInChrome(t, 'invalid', { id: 1, r: '11x1' });
      assert.equal(result.step, 0);
      assert.equal(result.max, 0);
      assert.match(result.ja, /3文字目.*再生できません/);
      assert.match(result.en, /Cannot start playback.*Character 3/);
    });

    test('共有手順の1手目で移動できないときは再生位置とシーク上限が0になり、手数と理由を知らせること', async (t) => {
      const result = await runInChrome(t, 'blocked', { id: 1, r: '3' });
      assert.equal(result.step, 0);
      assert.equal(result.max, 0);
      assert.match(result.ja, /1手目.*動けません/);
      assert.match(result.en, /move 1.*blocked/);
    });

    test('共有手順の3手目で移動できないときは2手目まで再生し、手数と理由を知らせること', async (t) => {
      const result = await runInChrome(t, 'blocked', { id: 1, r: '1111' });
      assert.equal(result.step, 2);
      assert.equal(result.max, 2);
      assert.match(result.ja, /3手目.*動けません/);
      assert.match(result.en, /move 3.*blocked/);
    });

    test('旧記録の移行、複数タブでの保存、復元失敗時の保護', async (t) => {
      const result = await runInChrome(t, 'storage');
      assert.deepEqual(result, { passed: true });
    });
  });
});
