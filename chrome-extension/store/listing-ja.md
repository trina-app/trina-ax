# Chrome Web Store listing (ja)

Detailed description for the developer console (translated from [listing-en.md](listing-en.md), written for extension 0.12.x). Button names follow the extension's own strings. The short description comes from the manifest's `_locales`.

## Detailed description (plain text, paste as is)

Claude Code、Codex、Claudeからそのまま使えます。アカウントは不要です。

ふだん使っているAIを、あなた自身のChromeで働かせましょう。サインイン済みのページ、開いているタブ、いつものセッションがそのまま使えます。サイトを開く、ページを読む、フォームに入力する、価格を比べる、表にまとめる、といったことを頼めます。Trinaには何も送られません。会社でTrina AXを使っている場合は、チームと連携することもできます（下の「Trina AXのチームと使う」を参照）。

Claude Code、Codex、Claudeで始める（Mac、Windows、Linux）
1. 拡張機能をChromeに追加し、アイコンをクリックします。
2. 「インストーラーをダウンロード」を押し、届いたファイルを開きます。Macは Trina AX Setup アプリ、Windowsはセットアッププログラム、Linuxはソフトウェアアプリで開くパッケージです。MacとWindowsでは、ターミナルも管理者パスワードも不要です。お使いのClaude Code、Codex、ClaudeアプリにTrina AXが追加され、開いたページが完了を知らせます。
3. AIアプリをいったん完全に終了して、開き直します。
4. AIに頼んでみましょう。「私のChromeでexample.comを開いて、要約して。」
5. Chromeのプロフィールを複数使っている（仕事用、個人用など）なら、すでに拡張機能が入っているプロフィールは1分以内に自動でつながり、あとから拡張機能を追加したプロフィールも同じようにつながります。ダウンロードし直す必要はありません。「すべてのプロファイルをつなぐ」は、まだ入っていないプロフィールでストアのページを開きます。

開発者向け：ターミナルでも同じことができます（Mac、Linux）： curl -fsSL https://trina.app/chrome/0.12.5/install.sh | sh

AIが初めてあるサイトを使おうとすると、小さなウィンドウが表示され、「今回のみ許可」「常に許可」「許可しない」から選べます。作業ごとに専用のウィンドウがバックグラウンドで動き、作業名のついたタブグループにまとまります。ほかのウィンドウやタブには触れません。どの作業も、拡張機能のアイコンから止められます。

Trina AXのチームと使う
Trina AXは、チームのためのAIワークスペースです。タブでチームを開き、拡張機能をクリックして「つなぐ」を押すと、チームのチャットがあなたのブラウザーで作業できるようになります。サイドパネル（アイコンをクリック、またはMacはAlt+Shift+T、WindowsとLinuxはCtrl+Shift+Yを押す）では、いま開いているページについて質問したり、スクリーンショットやファイルを添えたり、答えるAIを選んだりできます。サイトの承認と監査ログは、チームの管理下に残ります。

どれくらい使えるか
実在のWebサイトでの40件のタスクのテストで、すべてのツールに同じAIを使って比べたところ、40件中30件を解決しました。比べた中で最も優れたツールと同じ数で、全ツールが成功したタスクでは最速でした（中央値42.9秒、比較対象は58.7秒）。方法とグラフ：https://github.com/trina-app/trina-ax/tree/main/chrome-extension

安全のしくみ
• 決めるのはあなたです。AIが作業している間、Chromeには「このブラウザのデバッグを開始しました」というバーが表示されます。閉じると、すべて止まります。
• Claudeと同じく、AIがパスワード、コード、キーを入力するのは、あなたが渡したときだけ、頼んだ場所だけです。渡した内容は、回答とログでは[hidden key]と表示されます。
• 銀行、決済、暗号資産のサイトは、そのサイトごとに必ずあなたの明示的な許可が必要です。ご自身のパソコン上のアドレスは、ポートごとに許可が必要です。
• 拡張機能がCookieやサイトのストレージを読むことはありません。
• Claude Code、Codex、Claudeで使う場合、AIが求めたページの文章やスクリーンショットは、あなたのパソコン上のそのアプリにだけ渡り、そこからあなたが選んだAIプロバイダーに届きます。Trinaには送られません。

インストールは無料です。Claude Code、Codex、Claudeには、それぞれのアカウントが必要です。
