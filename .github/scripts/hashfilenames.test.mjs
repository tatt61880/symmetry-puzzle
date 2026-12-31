import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const script = fileURLToPath(new URL('./hashfilenames.mjs', import.meta.url));

function fixture(t, files) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pages-hash-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    const filename = path.join(directory, name);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, content);
  }
  return directory;
}

function hashed(name, content) {
  const extension = path.extname(name);
  const digest = createHash('sha256').update(content).digest('hex').slice(0, 16);
  return `${name.slice(0, -extension.length)}.${digest}${extension}`;
}

function run(directory) {
  execFileSync(process.execPath, [script, directory]);
}

test('フォントの参照を更新した後のCSSからハッシュを計算し、HTMLから両方を参照する', (t) => {
  const font = Buffer.from([0x77, 0x4f, 0x46, 0x32, 0, 0xff]);
  const fontPath = 'fonts/kosugi-maru/KosugiMaru-UI.woff2';
  const newFont = hashed(fontPath, font);
  const css = (name) => `@font-face { font-family: UI; src: url('../${name}?v=1#font') format('woff2'); }`;
  const newCss = hashed('css/main.css', css(newFont));
  const directory = fixture(t, {
    [fontPath]: font,
    'css/main.css': css(fontPath),
    'index.html': `<link rel="preload" as="font" href="/${fontPath}"><link rel="stylesheet" href="./css/main.css">`,
  });
  run(directory);
  assert.deepEqual(fs.readFileSync(path.join(directory, newFont)), font);
  assert.equal(fs.readFileSync(path.join(directory, newCss), 'utf8'), css(newFont));
  assert.equal(fs.existsSync(path.join(directory, fontPath)), false);
  assert.equal(fs.existsSync(path.join(directory, 'css/main.css')), false);
  assert.equal(
    fs.readFileSync(path.join(directory, 'index.html'), 'utf8'),
    `<link rel="preload" as="font" href="/${newFont}"><link rel="stylesheet" href="./${newCss}">`,
  );
});

test('ルート相対のフォントURLを更新し、外部URLや存在しないファイルと画像は変更しない', (t) => {
  const font = 'font data';
  const unchanged = ['url(https://example.com/fonts/ui.woff2)', 'url(//example.com/fonts/ui.woff2)', 'url(../fonts/missing.woff2)'].join(
    ', ',
  );
  const css = (name) =>
    `@font-face { font-family: UI; src: url( "/${name}" ), ${unchanged}; }\nbody { background: url(../images/icon.png); }`;
  const directory = fixture(t, {
    'fonts/ui.woff2': font,
    'images/icon.png': 'image',
    'css/main.css': css('fonts/ui.woff2'),
  });
  run(directory);
  const expected = css(hashed('fonts/ui.woff2', font));
  assert.equal(fs.readFileSync(path.join(directory, hashed('css/main.css', expected)), 'utf8'), expected);
});
