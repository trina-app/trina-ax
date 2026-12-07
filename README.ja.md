<div align="center">

<picture><source media="(prefers-color-scheme: dark)" srcset="editions/trina/branding/logo/mark-dark.svg"><img src="editions/trina/branding/logo/mark-light.svg" width="64" alt="Trina AXのロゴ"></picture>

<h1>Trina AX</h1>

<b>チーム全員で使うAIワークスペース。</b><br>
Trina AXは、チームのファイル・スキル・ツールを1台のサーバーにまとめます。全員のAIが、そこから仕事を始めます。<br>同僚のAIセッションをそのまま引き継げます。AIが開けるのは、質問した本人が開けるファイルだけです。

<a href="https://demo.trina.app"><img src="docs/images/readme/v4/try-demo-ja.png" height="40" alt="登録なしで1分お試し"></a>

<a href="https://ax.trina.app/download"><img src="docs/images/readme/v4/download-mac-ja.png" height="40" alt="Mac版をダウンロード"></a>&nbsp;&nbsp;<a href="https://ax.trina.app/download"><img src="docs/images/readme/v4/download-windows-ja.png" height="40" alt="Windows版をダウンロード"></a>&nbsp;&nbsp;<a href="https://apps.apple.com/app/trina-ax/id6829192435"><img src="docs/images/readme/v3/badge-app-store.svg" height="40" alt="App Storeからダウンロード"></a>&nbsp;&nbsp;<a href="https://play.google.com/store/apps/details?id=app.trina.ax"><img src="docs/images/readme/v3/badge-google-play.png" height="40" alt="Google Play で手に入れよう"></a><br>
<sub>Linux版（.deb、AppImage／x64・arm64）は<a href="https://ax.trina.app/download">ダウンロードページ</a>にあります</sub>

[Webサイト](https://ax.trina.app) · [ドキュメント](docs/README.md) · [料金](https://ax.trina.app/pricing) · [Discord](https://discord.gg/zUVfSR8MVk)

[English](README.md) · [한국어](README.ko.md) · 日本語 · [Español](README.es.md) · [简体中文](README.zh-CN.md) · [Bahasa Indonesia](README.id.md)

</div>

https://github.com/user-attachments/assets/9d48b157-441c-4612-a157-bc15418acce7

<p align="center"><sub>80秒でわかる、新入社員のAIが初日にできること。</sub><br>オープンソース（AGPL-3.0）・セルフホストなら無料、人数制限なし<br><br><a href="https://github.com/trina-app/trina-ax?tab=readme-ov-file"><img src="docs/images/readme/v4/star-ja.png" height="44" alt="GitHubでTrina AXにスターを付ける"></a><br><sub>そのあと、ページ上部の［☆ Star］を押してください。スターが増えると、ほかのチームもTrina AXを見つけやすくなります。</sub></p>

<br>

> [!NOTE]
> Trina AXは現在、活発に開発中です。機能や画面はよく変わり、リリースの間で一部が動かなくなることもあります。

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/v4/divider-dark.png"><img src="docs/images/readme/v4/divider-light.png" width="100%" alt=""></picture>

## 設定は一度だけ。チーム全員が使える。

**AIアカウントは、チームで1つ。** ClaudeかOpenAIのAPIキー1つ（または規約で認められたプラン）を接続すれば、チーム全員がそのアカウントで質問できます。トークンの上限は、人・グループ・チームごとに設定できます。

1人がチームのサーバーで一度設定すれば、ブラウザーでもアプリでも、全員のAIが最初の質問からそれを使えます。ほかの人がClaude Codeをインストールしたり、スキルをコピーしたりする必要はありません。各自がするのは、多くても自分のアカウントへのサインインだけです。

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/v4/set-up-once-ja-dark.webp"><img src="docs/images/readme/v4/set-up-once-ja-light.webp" width="100%" alt="1人がAIアカウント、Google、アプリ、会社のAPI、Slack、スキル、チームのファイルをTrinaサーバーで一度設定すると、MacのAlex、iPhoneのMina、WindowsのSam、ブラウザーのLeo、AndroidのJordan、全員のAIがそれを使えます。"></picture>

| | 一度だけ設定するもの | 全員が使えるもの |
| --- | --- | --- |
| **AIアカウント** | オーナーか管理者が、ClaudeかOpenAIのAPIキー、または規約で認められたプランを接続します。 | チーム全員がAIに質問できます。トークンの上限は、人・グループ・チームごとに設定できます。 |
| **Google** | ドライブのフォルダーを共有するか、チームのGoogleアカウントを1つ、Gmail・Calendar・Docs・Sheets用に接続します。 | 選んだ人がチャットで使えます。自分のアカウントも接続できます。 |
| **アプリ** | Higgsfield、Notion、Linear、GitHubなどを選ぶか、アドレスでどのMCPサーバーでも追加します。 | 全員のチャットでアプリのツールが使えます。サインインはチーム共通でも各自でも。 |
| **会社のAPI** | アドレス、キー、使い方のメモを登録します。 | AIが自社のシステムを呼び出します。呼び出せるのは、そのアドレスの配下だけです。 |
| **Slack** | オーナーか管理者が一度追加します。 | DMや、トリナを招待したチャンネルで、自分の権限のままトリナに聞けます。 |
| **スキル** | `SKILL.md`を書くか、`.claude`や`.codex`フォルダーにあるスキルをそのまま持ち込みます。 | 全員のAIが同じ手順で動きます。`/`で呼び出せます。 |
| **チームのファイル** | 全社・グループ・プロジェクト・チームスキル・個人フォルダーを、1つのドライブにまとめます。 | 全員のAIがチームのファイルから仕事を始め、その人が開けるものだけを開きます。 |

<table>
<tr>
<td colspan="2"><img src="docs/images/readme/v4/connected-apps.webp" alt="チーム全員に適用される管理 › 連携サービス：Google Drive、Gmail、Calendar、Docs、Sheets（一度設定すれば、各自はGoogleにサインインするだけ）、Slack、Notion、Linear、Atlassian、Canva、アドレスで追加"><br><sub>管理 › 連携サービス：一度設定すれば、チーム全員が使えます</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/images/readme/v4/team-drive-v2.webp" alt="チームのドライブ：Company-wide、Groups、Projects、Team skills、Personal"><br><sub>チームのドライブは1つ</sub></td>
<td width="50%"><img src="docs/images/readme/v4/team-skills-v2.webp" alt="チームスキルの一覧とBring my skills"><br><sub>チームスキル（自分のスキルも持ち込めます）</sub></td>
</tr>
</table>

<br>

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/v4/divider-dark.png"><img src="docs/images/readme/v4/divider-light.png" width="100%" alt=""></picture>

## みんなでできること

### 新人のAIも、チームリーダーと同じように働く

全員のAIが、同じチームのスキル・接続したアプリ・ファイルから仕事を始めます。だから新人が提案書やレポート、チェックリストをふだんの言葉で頼んでも、AIがチームのスキルとテンプレートを自分で見つけ、リーダーのAIと同じ手順で、同じ書式で作ります。

<img src="docs/images/readme/v9/same-skill.webp" width="100%" alt="Jordanの初出勤日、トリナのホームに「Welcome to Dawnroute, Jordan · Sam invited you」と表示されます。JordanがNorthwind Foods向けの提案書をふだんの言葉で頼むと、トリナがチームの提案書スキルとテンプレートを自分で見つけて使い、提案書が開きます。最後は「Same team skill, same result」：リーダーのSam（Dawnroute 6年目）と新人のJordan（初日）の提案書が、同じデザインで並びます。">

### 同僚のAIの使い方を見て、そのまま続きから

チームプロジェクトで同僚のAIセッションを開くと、何を頼んだのか、AIがどう進めたのかがそのまま見えます。そこから学んで、続きを頼めます。新しい回答はあなた自身の権限で処理され、ほかのセッションもGoogleドライブのファイルのように人やグループに共有できます。

<img src="docs/images/readme/v8/shared-sessions.webp" width="100%" alt="Food expoプロジェクトで、MinaがSamのExpo card newsのセッションを開き、Samのステップを広げてから結果を開きます。青緑の表紙のシンプルなカードニュース4枚です。Minaがチームの新しいブランド写真とカードニュースのスキルで作り直すよう頼むと、Minaの権限で処理されたトリナの回答が、同じファイルに写真入りの4枚を作り直します。大きなB14の表紙、箱のサイズ、展示会の10%オフ、午後2時のライブデモです。">

### チーム全体の頭脳で、あなたのパソコンで働きます

トリナのAIはチームのサーバーで動き、実際の作業はあなたのパソコンの自分のChromeで、サインイン済みのサイトを使って行います。あなたのパソコンは、サーバーに頼まれたことだけをします。許可したサイトを開く、接続したアプリを使う、［実行］で承認したコマンドを実行する、だけです。Webサイトでは購入・支払い、完全な削除、あなたとしての送信や投稿の前に確認します。

<img src="docs/images/readme/v9/your-chrome.webp" width="100%" alt="Minaがパソコンにある Expo booth staff.xlsx を添付し、自分のChromeで社内のイベント窓口にこの人たちを登録するよう頼みます。トリナはシートを読み、チームのExpo briefから窓口のアドレスを見つけて、MinaのChromeでDawnrouteのイベント窓口の2つのステップを入力します。4人と、木曜・金曜のシフトです。ページに「4 people and 8 shifts saved for booth B14」と表示されます。 続いてデスクトップアプリで、ブースのシフト表をCSVでダウンロードフォルダに保存するよう頼むと、トリナが実行するコマンドをそのまま見せ、Minaが［Run］を押すと自分のターミナルにファイルの中身が表示されます。">

### Googleドライブのようにフォルダーを共有。一人ひとりのAIも同じ権限に

Googleドライブと同じように、フォルダーを人やグループに共有し、閲覧者か編集者を選んだり、一部の人だけに制限したりできます。人からでもその人のAIからでも、ファイルへのリクエストはすべてサーバー上の1つの権限チェックを通るので、AIが開けるのは本人が開けるものだけです。MinaがFinanceを開けなければ、MinaのAIも開けません。[権限のしくみ](docs/PERMISSIONS.md)

<img src="docs/images/readme/v8/folder-access.webp" width="100%" alt="管理 › フォルダの権限で、管理者がSalesフォルダの共有ダイアログを開き、Marketingグループを追加し、アクセス制限をオンにしてMarketingを閲覧者にして保存します。「人ごとに開けるもの」でMinaの一覧を見ると、Financeは「開けない」にあります。MinaのAIもMinaが開けるフォルダだけを開きます。">

**ファイルを中身で探せる。** 毎晩、チームのAIが共有・グループ・プロジェクトのフォルダーにある新しいファイルと変更されたファイルを読み、何のファイルかをファイルごとに1行で書き残します。そのため、`temp.pdf`という名前のスキャンデータや`IMG_2031.jpg`という写真も、中身から見つかります。使うのはチームのAIアカウントで、個人フォルダーは読みません。架空のファイル2,238件でテストしたところ、Claude Codeが正しいファイルを見つけたのは184問中、この1行があると181問、ないと172問でした。

<table>
<tr>
<td width="50%"><h4>予約タスク</h4>一度頼めば、指定したスケジュールどおりにトリナが繰り返します。時刻はチームのタイムゾーンに合わせます。<br><br><img src="docs/images/readme/v4/scheduled-list.webp" alt="予約タスクの画面：6つのタスクと、それぞれの内容・繰り返す時刻・前回の実行結果"></td>
<td width="50%"><h4>ゲスト</h4>社外の人をグループトークやプロジェクトに招待できます。AIを使えるかどうかも選べます。<br><br><img src="docs/images/readme/v4/guest-room.webp" alt="代理店のゲストMorgan ReyesがいるLaunch emailグループトーク：件名の案、メンション、トリナの回答"></td>
</tr>
<tr>
<td width="50%"><h4>使用量と上限</h4>メンバーごとの回答数・トークン・推定コストがわかります。トークンの上限は、人・グループ・チームごとに設定できます。<br><br><img src="docs/images/readme/v4/usage-v2.webp" alt="管理者の使用量画面：メンバーごとのトークン、回答数、推定コスト"></td>
<td width="50%"><h4>まとめて検索</h4>⌘Kで、チャット・履歴・プロジェクト・ファイル・スキル・予約タスクから探せます。<br><br><img src="docs/site/images/search/palette.webp" alt="チャット、履歴、プロジェクト、ファイル、スキル、予約タスクを横断して探す⌘K検索"></td>
</tr>
<tr>
<td colspan="2"><h4>Slackのようなチームチャット。どのトークの横にもトリナ</h4>全員とグループごとのチャンネル、非公開チャンネル、DM、グループチャット、スレッド、@メンションを、Web・デスクトップ・スマホで使えます。自分にだけ見えるサイドチャットでトリナに聞き、ワンクリックで回答をトークに送れます。<br><br><img src="docs/images/readme/v4/team-chat.webp" alt="チームチャットのMarketingチャンネル：左にチャンネルとDM、リアクションと@メンション、チャンネルに送られた回答、右に開いたスレッド"></td>
</tr>
</table>

- **変更履歴**：人が変えても、その人のAIが変えても、変更はすべて残ります。どのバージョンにも戻せます。
- **アプリ内ブラウザー**：デスクトップアプリでは、チャットの横のパネルでトリナがWebサイトを開いて読み、クリックやフォーム入力までこなします。その様子を見ながら、［Stop］でいつでも止められます。［すべてのWebサイトを許可］をオンにしていなければ、新しいサイトを開く前に確認します。
- **アプリの通知をトークに**：Sentry、GitHub、Stripe、Jira、HubSpotからの通知が、カードになって届きます。
- **仕事のファイルを探す**：デスクトップアプリが、パソコンにある最近の仕事のファイルを見つけます。追加するのは、選んだものだけです。
- **ドキュメント**：ハングル文書（HWP/HWPX）の本文を読めます。PDFとPowerPointはプレビューできます。
- **どの端末でも**：Mac、Windows、Linux、iPhone、Android、どのブラウザーからでも使えます。6つの言語に対応しています。

<br>

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/v4/divider-dark.png"><img src="docs/images/readme/v4/divider-light.png" width="100%" alt=""></picture>

## Trina AXのつくり

1台のサーバーで、Claude CodeとCodexがチーム全体のエンジンとして動きます。みんなのデバイスはそのサーバーとやりとりし、サーバーはチームが接続したAIアカウントとやりとりします。

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/v5/architecture-dark.png"><img src="docs/images/readme/v5/architecture-light.png" width="100%" alt="みんなのデバイス（Mac、Windows、iPhone、Android、ブラウザー）が、チームのTrinaサーバーにつながります。サーバーの中では、1つの権限チェックが、エンジン（Claude CodeまたはCodex。Linuxでは専用のOSアカウントとサンドボックス）、チームのドライブ、接続したアプリの手前にあります。サーバーは、チームが接続したAIアカウントにリクエストを送ります。"></picture>

1台のサーバーがみんなのAIをどう分けているか: [技術的な詳細](docs/how-permissions-work.md)（英語）。

### AIは自分だけの権限を持ちません

ファイルへのリクエストは、人からでもその人のAIからでも、すべてサーバー上の1つの権限チェックを通ります。「入社時の規程を要約して」という同じ質問でも、人事のファイルを使えるのは、それを読む権限がある人が聞いたときだけです。スキルはAIに仕事のやり方を伝えるもので、権限を増やすことはありません。大きな依頼の一部をAIがヘルパーのAIに任せる場合も、各ヘルパーは同じ人として動き、ファイルへのリクエストごとに同じ権限チェックを受けます。

### Claude CodeとCodexは、Trinaのツールだけで動きます

どの方法でインストールしても、エンジン自身のシェルとファイルツール（Claude CodeのBash・Read・Editなど、Codexのシェルとパッチのツール）はオフにしています。AIが動けるのはTrinaのツールを通してだけで、そのツールで開くファイルはすべて、依頼した人の権限で確認します。

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/v5/engine-tools-dark.png"><img src="docs/images/readme/v5/engine-tools-light.png" width="100%" alt="Mina asks. The engine, Claude Code or Codex, has its own tools (Bash, Read, Edit, shell) turned off and can only call a Trina tool such as read file. The Trina server adds who asked, as Mina, which the AI cannot change or choose. One permission check runs: the Sales folder is allowed, Finance is blocked."></picture>

### エンジンはサンドボックスの中で動きます（Linuxサーバー）

Linuxサーバーでは、エンジンは専用のアカウントで、bubblewrap・Landlock・seccompのサンドボックスの中で動きます。このサンドボックスはLinuxだけのものです。オフィスMacではログイン中のユーザーとしてエンジンが動き、開発モードは本番環境レベルのアカウント分離ではありません。

### 秘密の情報は回答に出ません

AIがあなたの代わりにサイトにログインするとき、あなたが渡した秘密の情報を繰り返すことはありません。回答、手順、記録、ログには`[hidden key]`と表示され、入力したパスワードは文字数しか表示されません。チームのサーバーは、ブラウザーが読み取った内容のうち、キー・トークン・パスワードらしきものも、AI・チャットの記録・ログに届く前に隠します。

### 共有範囲を広げる前に確認し、アクセスは記録します

制限された内容が、より多くの人が見られる場所に書き込まれそうになると、サーバーが確認を求めます。オーナーと管理者がチームプロジェクトを開くには、まず自分をメンバーに追加する必要があり、そのことはメンバーに見え、アクティビティログにも記録されます。AIは、社内ネットワーク・ローカル・クラウドのメタデータのアドレスを開きません。AIが自分で書いたWebアドレスは、サイトごとに最初の1回、あなたに確認します。

### AIアカウントも請求も、自分たちのもの

Trinaが提供するのはワークスペースで、AIそのものではありません。自社の用途での利用が認められたClaudeやOpenAIのアカウント・プランを接続してください。AIの利用料は、接続したアカウントに請求されます。トークンの上限は、人・グループ・チームごとに設定できます。質問、関連する会話の履歴、依頼に必要なファイルやツールの内容は、そのプロバイダーに送られます。

### オープンソースで、セルフホストもできます

Trina AXはAGPL-3.0のオープンソースで、セルフホストなら無料、人数制限もありません。自社のLinuxサーバー、Windows PC、Docker、オフィスMacで動かすことも、Trinaにホスティングを任せることもできます。セルフホストでも、オフラインで動くわけではありません。接続したAIプロバイダーには、依頼ごとに必要な内容が送られます。[セキュリティと権限](docs/security-and-permissions.md)

<details>
<summary><b>データの扱い、制限、保証しないこと</b></summary>

### 保証しないこと

- セルフホストでも、オフラインで動くわけではありません。依頼に必要なコンテキストは、接続したAIプロバイダーに送られます。設定済みの外部連携には、その連携に関わるリクエストが送られます。CodexがWeb検索をするたびに、それまでの会話がOpenAIの検索サービスに送られます。管理者が許可して音声認識にOpenRouterを使う場合、動画・音声ファイルの音声はOpenRouterに送られます。サーバーは30分ごとに、自身の公開アドレスを`updates.trina.app`に問い合わせます（`MYCEL_EXIT_ADDRESS_CHECK=off`で無効にできます）。[詳細](docs/security-and-permissions.md)
- サーバーの運用者は、保存されたファイルとチャットを読めます。ホスティングでは、Trinaの運用者もこれに含まれます。アプリの管理者には、全員の個人的な会話を閲覧する機能はありません。
- フォルダーへのアクセス権を外しても、それ以前の回答は消えません。共有範囲を広げるときの確認は、包括的な情報漏えい対策（DLP）ではありません。
- セキュリティ認証の取得、完璧な回答、確実なコスト削減、法務・財務・人事判断の自動化は、いずれもうたっていません。出力内容と導入範囲は、人が確認してください。
- LinuxサーバーではOCRを実行しません。AIは写真やスキャンしたページを画像として見ますが、テキストでは検索できません。オフィスMacは、まだ動画を読めません。
- HWP/HWPXのテキストは、どのチームでも使えます。[プレビューとハングル文書の作成](resources/hwp/README.md)には、オプションの「HWPプレビュー」プラグインが必要です（macOS、またはglibc 2.39以降のLinux。Debian 12は非対応）。
- 接続の優先順位：本人が使える個人の接続が最優先で、その次は本人、グループ、チーム全体に割り当てられた接続の順に使われます。新規のTrinaチームは、AI の接続方法を自分で選びます（APIキーが一番上にあります）。ClaudeやChatGPTのサブスクリプション1つをチーム全体で使うサブスクリプションの共有は、オーナーまたは管理者がオンにするまでオフです。そのプランの規約がチームでの利用を認める場合にだけオンにしてください。既存チームの保存済み設定は、そのまま維持されます。**このソフトウェアの設定によって、AnthropicやOpenAIの規約上の許可が得られるわけではありません。** [接続の詳細](docs/FAQ.md)
- Linuxでのセルフホストには、Debian 12/13またはUbuntu 24.04、systemdとcgroup v2、amd64またはarm64、RAM 4GB、ディスク20GBが必要です。インストール、アップデート、バックアップからの復元は、社内のIT担当者が対応します。

</details>

<br>

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/v4/divider-dark.png"><img src="docs/images/readme/v4/divider-light.png" width="100%" alt=""></picture>

## はじめる

- **ブラウザーで試す**：インストール不要。架空のチームで試せます（AIはオフ）。[デモを開く](https://ax.trina.app/demo/ja/)
- **Trinaホスティング**：サーバーの運用は不要です。無料プラン（3人まで）で始めて、チームが大きくなったら月額プランに切り替えます。[料金プラン](https://ax.trina.app/pricing)
- **アプリ**：[Mac、Windows、Linux、iPhone、Android](https://ax.trina.app/download)。どのブラウザーからでも使えます。
- **セルフホスト**：自社のLinuxサーバー、Docker、オフィスのMacで動かせます。無料です。[Linux](docs/INSTALL-LINUX.en.md) · [Windows PC](docs/INSTALL-WINDOWS.md) · [Docker](docs/INSTALL-DOCKER.md) · [オフィスMac](docs/OFFICE.en.md) · [AIエージェントでインストール](docs/INSTALL-LINUX.en.md#install-with-your-ai-agent)

<b>Dockerでセルフホスト</b>（Linux、またはOrbStackを入れたMac）

```sh
git clone https://github.com/trina-app/trina-ax.git && cd trina-ax/docker
cp env.example .env && docker compose up -d --build
docker compose exec trina-ax trina-ax-setup-link   # リンクを開いてオーナーのアカウントを作成
```

Linux版のインストールより新しい方法で、まだテストは少なめです。Ubuntu 24.04のサーバーでは、先にホスト側の設定が1つ必要です。[Dockerガイド](docs/INSTALL-DOCKER.md)

<b>自分のパソコンで10分で試す</b>（架空のチーム・AIはオフ）

```sh
git clone https://github.com/trina-app/trina-ax.git && cd trina-ax
bun install --frozen-lockfile && bun run demo   # → http://127.0.0.1:19760 · alice / teamax-demo-1
```

Bun 1.3.12とGo 1.27以上が必要です。本番環境向けのインストールではありません。[詳しい手順](docs/QUICKSTART.md)

<br>

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/v4/divider-dark.png"><img src="docs/images/readme/v4/divider-light.png" width="100%" alt=""></picture>

## コミュニティ

Trina AXがチームの役に立ったら、GitHubで⭐を付けて応援してください。ほかのチームにも見つけてもらいやすくなります。

[Discord](https://discord.gg/zUVfSR8MVk) · [X](https://x.com/trina_ax) · [リリース](https://github.com/trina-app/trina-ax/releases/latest) · [変更履歴](CHANGELOG.md) · [サポート](SUPPORT.md) · [貢献ガイド](CONTRIBUTING.md) · [セキュリティ](SECURITY.md) · [開発](docs/DEVELOPMENT.md) · [設定](docs/CONFIGURATION.md) · [llms.txt](llms.txt)

アプリは英語、韓国語、インドネシア語、日本語、スペイン語、簡体字中国語に対応しています。画像に登場する会社と人物は、すべて架空のものです。

<br>

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/v4/divider-dark.png"><img src="docs/images/readme/v4/divider-light.png" width="100%" alt=""></picture>

## ライセンス

[AGPL-3.0-only](LICENSE)のもとで、商用利用も含めて自由に使えます。改変版をネットワーク経由で提供する場合は、その利用者にソースコードを提供してください。クラウドプロトコルには、別途MITライセンスが適用されます（[ライセンス](shared/src/cloud-protocol/LICENSE)）。[NOTICE](NOTICE) · [サードパーティ通知](docs/THIRD-PARTY-NOTICES.md)

Claude CodeとCodexには、それぞれ独自の規約があります。本プロジェクトは、AnthropicおよびOpenAIの公認を受けたものではありません。ClaudeはAnthropicの商標です。
