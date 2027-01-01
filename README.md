# 対称パズル (Symmetry Puzzle)

青い操作キャラでオレンジ色のブロックを押し、対称な図形を作るブラウザパズルです。

[ブラウザで遊ぶ](https://tatt61880.github.io/symmetry-puzzle/)

## クリア条件

オレンジ色のマスをすべて、辺と辺でつながったひとつの図形にします。その形が選んだパズルの条件を満たせばクリアです。各パズル名からレベル1を遊べます。

| [線対称<br>パズル](https://tatt61880.github.io/symmetry-puzzle/?mode=line&id=1) | [点対称<br>パズル](https://tatt61880.github.io/symmetry-puzzle/?mode=point&id=1) | [線対称＆点対称<br>パズル](https://tatt61880.github.io/symmetry-puzzle/?mode=special&id=1) |
| :---: | :---: | :---: |
| <img src="images/example-valid-1-line.png" alt="横向きのT字形" width="55"> | <img src="images/example-valid-1-point.png" alt="180度回すと重なる階段形" width="55"> | <img src="images/example-valid-1-special.png" alt="線対称かつ点対称な正方形" width="55"> |
| 直線で折ると重なる | 180度回すと重なる | 線対称と点対称の両方 |

## 操作

| 操作 | 画面のボタン | キーボード |
| --- | --- | --- |
| 上下左右に移動 | 方向ボタン | 矢印キー または `W` `A` `S` `D` |
| 対称軸操作（対応レベルのみ） | 方向ボタンの中央 | `Enter` |
| 1手戻す／戻した手を進める | 1手戻す／1手進める | `Z`／`Y` |
| 最初からやり直す | リトライ | `R` |

同じレベルでも、異なる形でクリアできることがあります。見つけた完成形は「形状」で確認できます。クリア手数と完成形はブラウザに自動保存され、タイトル画面の王冠ボタンから記録のバックアップと復元ができます。

## 動画・配信での利用

対称パズルのプレイ動画、生配信、スクリーンショットの公開は、個人・法人を問わず、収益化を含めて自由です。事前の連絡は不要です。

解き方などのネタバレもOKです。<br>
ゲーム内の音もそのまま使えます。

ゲームのURLを載せていただけると嬉しいです。<br>
<https://tatt61880.github.io/symmetry-puzzle/>

## Videos and streaming

Individuals and organizations are free to share gameplay videos and screenshots of Symmetry Puzzle, livestream the game, and monetize this content. No advance notice is required.

Spoilers, including puzzle solutions, are OK too.<br>
You can use the in-game audio as is.

I'd appreciate it if you included a link to the game.<br>
<https://tatt61880.github.io/symmetry-puzzle/>

## レベルと記録の仕組み

レベルのURLでは、`mode` でパズルの種類を、`id` でレベル番号を指定します。`r` に手順を指定した場合は、再生ボタンを押すと手順の再生が始まります。再生結果は記録に残りません。

| 変更したい箇所 | 主なファイル |
| --- | --- |
| 収録レベルとお手本の手順 | [線対称](src/levels-line.js)・[点対称](src/levels-point.js)・[線対称＆点対称](src/levels-special.js) |
| 移動とクリア判定、盤面の描画 | [class-level.js](src/class-level.js) と [class-board-renderer.js](src/class-board-renderer.js) |
| クリア記録とバックアップ、IndexedDBへの保存 | [class-savedata.js](src/class-savedata.js) と [class-record-store.js](src/class-record-store.js) |

収録レベルのクリア記録は、パズルの種類と盤面の内容にひも付きます。同じレベル番号でも盤面を差し替えると別の記録になります。

## ローカルでの実行

リポジトリ直下で `python -m http.server 8000 --bind 127.0.0.1` を実行し、ブラウザで [127.0.0.1:8000 を開きます](http://127.0.0.1:8000/)。

開発にはNode.js 24とnpmを使います。リポジトリ直下で `npm ci` を実行してから、目的に応じて次のコマンドを使います。

| コマンド | 内容 |
| --- | --- |
| `npm test` または `make test` | レベルデータ、ゲームの動作、ブラウザでの操作、公開時のファイル名と参照先の書き換えをテスト |
| `npm run test-basic` | ゲームの基本動作のみをテスト |
| `npm run solve -- --mode line --id 1` | 線対称レベル1の解を探索 |
| `npm run format:check` | ファイルを書き換えずに書式を確認 |
| `npm run lint` | コードの検査と自動修正・整形 |
| `npm run lint:check` | ファイルを書き換えずにコードと書式を検査 |

GitHub Pages には、`npm run lint:check` とテストに合格したコミットだけを公開します。

ブラウザのテストにはChromeを使います。既定の場所にない場合は、環境変数 `CHROME_BIN` に実行ファイルのパスを指定してください。

### Webフォント

GitHub Pagesへの公開時に、アプリで使う文字を収録した小杉丸ゴシック（Kosugi Maru）の軽量版を生成します。ブラウザは軽量版を優先し、読み込みに失敗したときだけGoogle Fontsを利用します。クローン直後も、フォントを生成せずに遊べます。

手元では `make font` で生成できます。`npm ci` を実行済みなら `npm run font` でも生成できます。`make all` でも更新の要否を確認します。完全版は初回に取得して `.cache/fonts/` に保存し、次回から再利用します。
