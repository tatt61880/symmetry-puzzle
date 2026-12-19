import fs from 'node:fs';
import { HtmlValidate, Parser, TextNode } from 'html-validate';

const file = 'dist/index.html';
const html = fs.readFileSync(file, 'utf8');
const config = await new HtmlValidate().getConfigFor(file);
const targets = new Parser(config).parseHtml(html).querySelectorAll('#title-version');
const [title] = targets;
if (
  targets.length !== 1 ||
  !title.matches('#header #top > span') ||
  title.childNodes.length !== 1 ||
  !(title.firstChild instanceof TextNode)
) {
  throw new Error(`${file}: タイトルのバージョン欄を一意に特定できません。`);
}

// HTML全体を再出力せず、タイトル欄のテキストだけを差し替える。
const { offset, size } = title.firstChild.location;
if (html.slice(offset, offset + size) !== 'LOCAL') {
  throw new Error(`${file}: バージョン欄が LOCAL ではありません。`);
}

const date = new Date().toLocaleDateString('ja-JP', {
  timeZone: 'Asia/Tokyo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const version = 'v' + date.replaceAll('/', '.');
fs.writeFileSync(file, html.slice(0, offset) + version + html.slice(offset + size));
