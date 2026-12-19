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

const timestamp = new Date().toLocaleString('ja-JP', {
  timeZone: 'Asia/Tokyo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});
const [date, time] = timestamp.split(' ');
const version = 'v' + date.replaceAll('/', '.');
const datetime = `${date.replaceAll('/', '-')}T${time}+09:00`;
const label = `<time class="version-info" datetime="${datetime}" aria-description="${timestamp} JST">${version}</time>`;
fs.writeFileSync(file, html.slice(0, offset) + label + html.slice(offset + size));
