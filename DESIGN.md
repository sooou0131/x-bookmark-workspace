# デザインメモ

**役割**: Xで気になったポストを、読んでいた画面から離れず整理する。  
**約束**: ポストを持ち上げ、フォルダへ入れる操作をすぐ理解できる。  
**実物**: Xのポストそのものの複製プレビューと、位置を保存できるフォルダ。  
**維持する要素**: Xの本文・操作系、青いフォルダ、落ち着いたシステム書体、ユーザー指定のSキー。

画面構成は、整理時に背景を暗くぼかし、フォルダを左右の空間に配置する。フォルダ数やウィンドウの高さに応じて余りをスクロール一覧へ収める。管理画面はフォルダのサイドバーとポストのコンテンツ領域を分け、フォルダ内にはアイコン・リスト・タイムラインの3つの表示を用意する。色は青を操作とフォルダの識別に使い、面は薄い青灰色・白・濃い文字を基調とする。操作部は半透明、ポスト本文は不透明にして、装飾より判読性を優先する。

Inspo MCPでは [Design Maestro](https://designmaestro.io/)、[flomo](https://flomoapp.com/)、[Anima](https://animaapp.com/) を比較した。システム書体を中心にした道具の密度、余白と情報の階層、選択中の操作を目立たせる考え方を参考にし、マーケティング用のグローや大きな見出しは本製品に持ち込んでいない。Inspoの返した資料は主に製品紹介画面であり、Finderそのものの操作画面ではない。

Appleの [Materials](https://developer.apple.com/design/human-interface-guidelines/materials)、[Sidebars](https://developer.apple.com/design/human-interface-guidelines/sidebars)、[Split views](https://developer.apple.com/design/human-interface-guidelines/split-views) も参照し、透明感は主に操作層に使い、一覧を移動先として利用できる構成にした。実装はCSSによる独自表現であり、macOSのネイティブLiquid Glass素材を利用しているわけではない。フォルダと各種UIアイコンは本プロジェクト用のSVGで作成した。

自由配置は[MacのFinderのアイコン表示](https://support.apple.com/ja-jp/guide/mac-help/mchlp2209/mac)を参考に、フォルダの絵と名前・件数だけを置く。本体の中央で移動し、絵の端や角で縦横比を保って拡大・縮小する。端ではカーソルが変わり、キーボードで選んだときとドロップ先になったときは名前ラベルで示す。短い左クリックは中身を開き、右クリックと長押しは同じ操作メニューを開く。

Product Designの画像比較手順で、添付のラフとFirefoxで撮影した同じ整理状態を並べて確認した。Creative Productionのスタイル指針も参照したが、この実行環境では同プラグインが要求するボードの直接表示呼び出しを利用できず、ボード生成は行っていない。アイコンをSVGで自作するという依頼を優先し、画像生成素材は使っていない。


## 0.1.7 design direction

Job: organize saved X posts without leaving the reading flow.
Claim: X-style controls with the explicitly requested Mac folder interaction.
Proof: the same working folders, saved posts, views and settings.
Keep: storage format, gestures, folder positions/sizes and customization.

Public X DOM measurements: Chirp/system font stack, 15px/20px body, pill buttons, thin borders, 24px modal corners. Public onboarding differs from an authenticated timeline. Runtime computed styles take precedence over three-theme fallback palettes. Only extension shadow-root CSS variables are written; theme changes do not rebuild forms or persist data. Custom SVG folders, compact menus and Finder views are intentional Mac exceptions.


## 0.1.9 メディア表示

Job: 保存した画像・動画を見渡し、Xから離れず開いて見る。
Claim: 添付見本と同じく、画像そのものを主役にする。
Proof: 3列の実メディア一覧、原寸URLの画像、操作できる動画プレーヤー。
Keep: X由来の色・書体・操作部と、Mac風フォルダ、既存3表示、データと保存日時。

場所は既存の表示切替の4つ目。別の設定導線は作らない。ギャラリーは3列、4px間隔、枠と説明カードなし。動画だけ控えめな再生アイコンを添える。正方形のプレビューから、黒背景のビューアで全体表示へ移る。モバイルでも3列を保ち、ビューアは画面幅に合わせる。移動／終了／拡大は44pxの操作領域とキーボード操作を持つ。写真の切り抜きは一覧のみ、原寸画像や動画はobject-fit:contain。メディア以外の見た目・操作を変更しない。
