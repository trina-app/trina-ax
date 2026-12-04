# Chrome Web Store listing (zh)

Detailed description for the developer console (translated from [listing-en.md](listing-en.md), written for extension 0.12.x). Button names follow the extension's own strings. The short description comes from the manifest's `_locales`.

## Detailed description (plain text, paste as is)

直接搭配 Claude Code、Codex 或 Claude 使用，无需账号。

让你已经在用的 AI 在你自己的 Chrome 里工作：用你已登录的页面、你的标签页、你真实的会话。你可以让它打开网站、阅读页面、填写表单、比较价格或整理成表格。不会向 Trina 发送任何内容。如果你的公司在用 Trina AX，也可以连接团队（见下文“搭配 Trina AX 团队”）。

搭配 Claude Code、Codex 或 Claude 使用的开始方法（Mac、Windows、Linux）
1. 把扩展添加到 Chrome，然后点击它的图标。
2. 点“下载安装程序”，打开下载的文件：Mac 是 Trina AX Setup 应用，Windows 是安装程序，Linux 是在软件应用里打开的安装包。Mac 和 Windows 不需要终端，也不需要管理员密码。它会把 Trina AX 添加到你已装的 Claude Code、Codex 和 Claude 应用；打开的页面会告诉你何时完成。
3. 彻底退出你的 AI 应用，再重新打开。
4. 对你的 AI 说：“在我的 Chrome 里打开 example.com，帮我总结一下。”
5. 用了多个 Chrome 配置文件（工作、个人）？已装扩展的配置文件会在一分钟内自动连接，之后才添加扩展的配置文件也一样，不用再下载任何东西。“连接所有个人资料”会在还没装扩展的配置文件里打开商店页面。

开发者也可以在终端里做同样的事（Mac、Linux）：curl -fsSL https://trina.app/chrome/0.12.5/install.sh | sh

AI 第一次要用某个网站时，会弹出一个小窗口问你：允许一次、始终允许，或不允许。每个任务都在自己的后台窗口里进行，放在以任务命名的标签页组里。你的其他窗口和标签页不会被动。随时可以在扩展图标里停止任何任务。

搭配 Trina AX 团队
Trina AX 是面向团队的 AI 工作空间。在标签页里打开你的团队，点击扩展，然后点“连接”。之后团队对话就能在你的浏览器里工作。侧边栏（点击图标，或在 Mac 上按 Alt+Shift+T、在 Windows 和 Linux 上按 Ctrl+Shift+Y）可以让你就当前页面提问、附上截图或文件，并选择由哪个 AI 来回答。网站审批和审计日志都留在你们团队手里。

效果如何
在我们用真实网站做的 40 个任务测试中，所有工具都用同一个 AI，它完成了 40 个里的 30 个，和我们比较过的最佳工具一样多，而且在所有工具都成功的任务上速度最快（中位数 42.9 秒，对比 58.7 秒）。方法和图表：https://github.com/trina-app/trina-ax/tree/main/chrome-extension

内置的安全保障
• 由你做主。AI 工作时，Chrome 会显示“已开始调试此浏览器”的提示条；关掉它，一切就会停止。
• 和 Claude 一样，只有在你提供密码、验证码或密钥时，AI 才会在你指定的地方输入。你提供的内容在回答和日志里会显示为 [hidden key]。
• 银行、支付和加密货币网站，每个网站都必须得到你的明确同意。你自己电脑上的地址，每个端口都需要同意。
• 扩展从不读取你的 Cookie 或网站存储数据。
• 搭配 Claude Code、Codex 或 Claude 使用时，AI 要求的页面文字和截图只会发给你电脑上的那个应用，再由它发给你选择的 AI 提供商，不会发给 Trina。

免费安装。Claude Code、Codex 和 Claude 需要各自的账号。
