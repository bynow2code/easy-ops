# 开发文档

> 面向使用者的内容见 README（[English](../README.md) / [中文](../README.zh.md)）。本文只讲开发、测试与发布。

## 环境要求

- Node.js 22+（CI 使用 22）
- npm

## 常用命令

```bash
npm install          # 装依赖（会触发 electron-builder install-app-deps 重建原生模块）
npm run dev          # 开发模式（electron-vite dev）
npm run typecheck    # 三进程类型检查（tsc --noEmit，node + web 两套）
npm test             # 全量单测（vitest run）
npm run test:watch   # 单测监听模式
npm run build        # typecheck + electron-vite build
npm start            # 预览构建产物
```

> ⚠️ **主进程改动后要确认应用真的重启了**：electron-vite 会重新构建 `out/main`，但实测存在「构建完成、Electron 没重启」的情况（旧进程继续跑旧代码）。看 dev 日志里有没有新的一行 `start electron app...` / `DevTools listening on ...`；没有就手动 `kill` 掉 Electron 进程重启。改渲染层文件触发 HMR 会重置渲染层 store（开着的终端卡片会没掉），主进程侧正常回收。

## 架构

三进程结构，**没有独立 HTTP server**，渲染层的一切能力都经 IPC 取得：

```
src/
├── main/          # 主进程（CJS 输出）
│   ├── index.ts       # 入口：单实例锁、store 装配、IPC 注册、退出时回收终端
│   ├── window.ts      # 窗口创建
│   ├── ipc/           # IPC 通道注册（scripts / groups / shell / pty / config / updater / window；settings 与 app 内联在 index.ts）
│   ├── store/         # 数据层：scripts、settings、persistence、transfer（导入导出）
│   ├── pty/           # 终端：PtyManager（唯一会话表，经 nodePtyAdapter 适配）、shell 检测与解析（shell / shellResolver / env）、runner、title、probe（启动探测）
│   └── updater/       # 更新：version、progress、mac（自研替换）、win-linux（electron-updater）
├── preload/       # contextBridge 暴露 window.api（附 index.d.ts 类型声明）
├── renderer/      # React + antd
│   └── src/
│       ├── App.tsx            # 顶栏（版本 + 主题三态 + 设置入口）与工作区
│       ├── components/        # Sidebar / ContentPanel / ScriptEditor / ScriptFormModal
│       │                      # GroupFormModal / SettingsModal / UpdatePanel / Splitter
│       │                      # TerminalDock / TerminalView / TabCloseGuard / UnsavedDraftGuard
│       │                      # WebPanel / WebPanelSiteModal（终端下沿的网页面板）
│       ├── store/             # zustand：useAppStore（脚本/分组/表单）、useTerminalStore（终端会话）
│       ├── settings/          # shellOverride：shell 下拉选项与失效值判定（纯函数）
│       ├── editor/            # shellKeywords：命令补全词表
│       ├── theme/             # 主题三态与 CSS 变量注入
│       └── utils/             # toUserMessage（剥 IPC 错误前缀）、multiSelect（多选范围）、treeDnd（拖拽落点）
│                              # aiContext（终端上下文打包）、fillComposer（聚焦输入框脚本）、appEvents（跨组件事件名）
└── shared/        # 三进程共享的类型与校验（types.ts、webPanel.ts）
```

### 关键约定

- **主进程保持 CJS 输出**（`electron-store@8` 是 CJS，不能升到纯 ESM 的 11.x）。
- **校验双侧做**：名称长度等约束在主进程（权威），渲染层做即时反馈。
- **中英文 i18n（`Settings.language: 'auto' | 'zh' | 'en'`，默认 `'auto'` 跟随系统，英文为兜底默认）**：`DEFAULT_SETTINGS.language = 'auto'`。`'auto'` 下 `resolveLocale` 按系统 locale 判定（`zh*` → `'zh'`，其余含 `C` / `POSIX` 及未知系统 locale → `'en'`，供 AppImageHub 等外部目录收录测试使用）；也可显式强制 `'zh'` / `'en'`（`preference` 为 `undefined` 时同样落 `'en'`）。渲染层 store 初始 `language: 'auto'`、`locale: 'en'`，`index.html` 初始 `lang="en"`，启动后从 `app:info` 拿到系统 locale 再精确解析。主进程 `systemLocaleTag()` 依次读 `LC_ALL` / `LC_MESSAGES` / `LANGUAGE` / `LANG`，未设再读 `app.getLocale()`。
  - 渲染层：`i18n/messages.ts` 以 `zh` 为基准键（改中文文案只改这里），`en` 类型为 `Record<MessageKey, string>`，**漏翻任何 key 都会 typecheck 报错**；组件内一律用 `useT()` 取 `t`（订阅 locale 自动重渲染），非组件回调用 `tNow()`。启动时 `main.tsx` 先用 `localStorage('scriptman-locale')` 防首帧闪烁（回退读旧键 `easyops-locale`），`App` 挂载及收到 `SETTINGS_CHANGED_EVENT`（导入配置）后调 `syncLanguageFromSettings()` 权威同步；antd 组件库文案在 `main.tsx` / `ThemeProvider` 的 `ConfigProvider` 同步切 `zh_CN`/`en_US`。
  - 主进程/共享层：错误与弹窗文案走 `src/main/i18n.ts` 的 `mt(key, locale, vars)`（含 `types.ts` 校验器的 `locale` 可选参数），**所有新增 `locale` / `getLocale` 参数默认 `'zh'`**，纯函数与测试不读系统环境；生产入口（`main/index.ts`、IPC 层）显式注入 `resolveAppLocale(settings.language)`。所有面向用户的提示（界面文案、aria/Tooltip、toast、确认弹窗、表单校验、错误 toast、主进程报错与更新提示、原生错误弹窗、代码补全 detail `shellKeywords.ts`、AI 提示词模板）都有中英文版本；预设站点展示名统一用英文品牌 `DeepSeek`/`Doubao`（旧默认名「豆包」在读盘/导入时由 `migrateWebPanelPresetNames` 迁移；用户自定义名称不强行翻译）。`shellKeywords.completionsFor` 默认实时读 i18n store，CodeMirror 补全源无需重建。测试侧：Vitest `setupFiles` 的 `tests/renderer/i18nSetup.ts` 给既有中文组件用例预置显式 `zh`（测试自己的 `beforeEach` 可覆盖），主进程中文契约用例在 settings 夹具里显式 `settings.update({ language: 'zh' })`；英文与默认英文用例见 `tests/main/locale.test.ts`、`tests/renderer/i18n.test.tsx`。
- **脚本投喂用「写临时文件后执行」**：把脚本内容写入系统临时目录的 `easyops-<runId>.sh`，再让交互式 shell 用 POSIX 点命令 `.` 执行它（`/bin/sh` 在 dash 下无 `source` 内建；仅 `csh`/`tcsh` 无 `.` 内建改用 `source`；WSL 会话里经 `wslpath` 换算路径），而不是逐行写进 shell。
- **终端只保留「关闭」一个概念**：`\x03` + `pty.kill()`；中断脚本请用 `Ctrl+C`。
- **IPC 错误文案**：`ipcMain.handle` 抛出的错误会被 Electron 包成 `Error invoking remote method 'x': <原文>`，渲染层展示前必须过 `toUserMessage()` 剥前缀，否则中文错误契约失效。
- **根元素不出现滚动条**（`theme.css` 的 `html, body { overflow: hidden }`，勿移除）：antd 浮层（Tooltip / Dropdown / Modal）是 portal 到 body 的绝对定位元素，贴近视口边缘时会撑大根元素的滚动区；而全局滚动条是自绘的 8px 占宽条，一出现就让视口客户区变窄，`position: fixed; inset: 0` 的最大化终端随之变窄并触发 xterm refit —— 鼠标停着不动时这条链会来回反复，表现为界面抖动。应用内所有滚动由内部容器的 `overflow: auto` 承担。
- **品牌更名约定（`EasyOps` → `Scriptman`：彻底换名 + 启动静默迁移）**：对外与内部标识均已换为 `Scriptman` / `scriptman`：`appId: com.scriptman.app`、`package.json` `name: scriptman` 与 `desktopName: scriptman.desktop`、`userData` 为 `<appData>/scriptman`、store 文件 `scriptman-scripts.json` / `scriptman-settings.json`、webview 分区前缀 `persist:scriptman-web-`、语言缓存键 `scriptman-locale`（读盘回退旧键 `easyops-locale`）、metainfo `<id>com.scriptman.app</id>` 与 `scriptman.metainfo.xml`；**GitHub 仓库也已迁至 `bynow2code/scriptman`**（`publish.repo`、`mac.ts` `REPO`、`main/index.ts` `REPO_URL`、README 下载链接与 metainfo 图片 URL 均已同步，GitHub 对旧地址 `easy-ops` 自动重定向作为兜底，不要重新建同名旧仓库否则重定向失效）。**两个升级适配点**：① 数据迁移在 `src/main/store/migrateUserData.ts`（`migrateLegacyUserData`），在 `main/index.ts` 的 `app.requestSingleInstanceLock()` 与 `electron-store` 之前同步执行——新目录不存在则把 `<appData>/easyops` 整目录 `renameSync` 搬来（`cpSync` 兜底不删旧目录且排除核心 JSON），核心 JSON 与分区兜底拷贝都先落 `.migrating` 临时路径再 `renameSync` 原子落盘、成功后删源文件（防止半截文件/半截目录被误判为已迁移），目标已存在绝不覆盖，分区目标恒在新目录 `Partitions` 下；② **Windows NSIS 原地升级靠 `electron-builder.yml` 的 `nsis.guid: 90a87634-df01-505c-9db5-0c476eeb41a5` 钉住旧 `com.easyops.app` 派生 UUID**（NSIS 的 `INSTALL_REGISTRY_KEY` / 卸载键由 `guid` 而非 `appId` 派生，见 `NsisTarget.js` 与 `installUtil.nsh`），保证注册表键不变、复用旧 `InstallLocation` 安装目录原地替换而不装两套——改 `appId` 时绝不能去掉这个 `nsis.guid`。注意 AppImageHub 的 `<id>` 改了会被外部目录视为新收录条目，属预期。
- **主窗口沙箱与草稿唯一口径**：主窗口 `sandbox: true`、`contextIsolation: true`、`nodeIntegration: false`，并拦截跳往外部地址的 `will-navigate`（当前页自身重载放行，webview 仍由 `will-attach-webview` 另行收紧）。preload 因此只依赖 `contextBridge` / `ipcRenderer`，复制到剪贴板走 `clipboard:writeText` IPC 由主进程写入。未保存草稿（dirty draft）判定统一在 `renderer/src/utils/drafts.ts`（`isDraftDirty` / `dirtyDrafts`），页签橙点、`TabCloseGuard`、`UnsavedDraftGuard` 与 `ContentPanel` 共用；删除脚本/分组与复制脚本时也统一感知草稿（删除提示未保存草稿数，复制优先带草稿内容）。
- **网页面板用 `<webview>` + 逐站点 `persist:` 分区**：webview 是独立 webContents，不受 `X-Frame-Options` / CSP `frame-ancestors` 约束（换成 iframe 会被这些头直接挡死，这是选型的唯一理由）。安全闸门在 `window.ts` 的 `will-attach-webview`：剥掉 preload、禁 Node、强制 contextIsolation/sandbox，且只放行 http(s)。分区名由站点 id 拼成（`persist:scriptman-web-<id>`）——**改 id 等于换一份登录态**，所以站点 id 只允许 `[a-z0-9-]` 且落盘后不要动。站点列表的清洗只有 `shared/webPanel.ts` 一处（读盘、写盘 patch、配置导入三路共用）。
- **顶栏拖拽区与系统右键菜单**：自绘顶栏是 `-webkit-app-region: drag`，Windows 右键这里会弹系统窗口菜单（最小化/最大化/移动/关闭…）；DOM 的 `contextmenu` + `preventDefault` 拦不住（Chromium 在派发 DOM 事件前就按标题栏处理了）。顶栏已加 `onContextMenu` 拦截；**更隐蔽的是终端最大化时**：顶栏被右列容器盖住、但其 drag 区仍在原位，而 Chromium 对拖拽区的判定优先于 DOM 层级，右键上移到视口顶部的终端卡片头部会被判成「右键标题栏」→ 弹系统菜单。因此最大化时通过 `.app-topbar-maximized` 关掉顶栏拖拽区（`theme.css`），此时顶栏不可见，无副作用。
- **webview 用 `position:absolute; inset:0` 贴合容器，不用 `width/height:100%`**：内容区高度来自 flex + minHeight（非显式 height），CSS 规则下百分比高度会退化成 `auto` —— webview 拿默认高度、内部页面按更大视口排版，内容超出容器却被 `overflow:hidden` 裁掉，表现为「看得见消息但滚不动、也没有滚动条」。inset 定位让 webview 精确拿到容器高度。
- **网页面板有像素下限，不用通用 25% 比例下限**：`WEB_PANEL_MIN_CONTENT_HEIGHT = 240`（内容区），面板下限 = 240 + 38 头部 + 2 边框 = 280px。拖动（`webPanelRatioFromPixels`）和键盘微调都先按像素夹、再套比例区间；面板 `minHeight` 与内容区 `minHeight` 双保险，窗口 resize 或旧配置 ratio 偏小时也不会把网页压到「输入框占满、消息列表不能滚动」。极矮容器里像素下限优先于 75% 比例上限。
- **终端最大化时，铺满视口的（准确说是留 10px 边距后铺满）是右列容器（`App.tsx` 的 `terminalColumnStyle`），不是 TerminalDock 自己**：容器 `inset: 10` + `padding: 10` + `gap: 2`，终端卡片与 AI 条作为上下两块嵌在里面，四周留边距、彼此只留一条 2px 窄缝。最大化时整条工具条都不渲染（「N 个终端」计数与「关闭全部」在单卡片视图里都是噪音，关当前终端走卡片头部的 ×）。进入最大化时 AI 面板自动收起（专注看输出），但 webview 不卸载；退出最大化不自动展开，是否展开交给用户。已在最大化时点「问 AI」仍能展开。收起逻辑必须等设置读完再判，否则会被 `settings.get()` 的 `setOpen()` 覆盖回去。**不要给 WebPanel 单独做 `fixed` 浮层**（曾做过 z-index 1001 的贴底浮层，两张卡片叠着不美观，用户明确否掉）；也不要靠「点 AI 退出最大化」绕过。容器自身不加描边，避免与里面两张卡片的边框叠成三层。
- **自动填入完全在页面上下文里做（`executeJavaScript`），不走 CDP**：真机验证过 `Input.insertText` 不生效——用户点的是终端卡片，webview 的 webContents 没有系统焦点，协议级输入被丢弃；且每次插入都要 attach/detach 调试器，与 DevTools 互斥。`utils/fillComposer.ts` 按输入框种类分三条路，可靠性递减：① textarea/input 用原生 setter 覆盖 `value` 再派发 `input`（React 受控组件只认这条，**直接赋 `.value` 不会触发 onChange**）；② contenteditable 全选后 `execCommand('insertText')`（触发 beforeinput/input）；③ 合成 `paste` 事件 + DataTransfer 兜底。统一是**覆盖**语义，连点两次不会叠成两份。失败时 `console.warn` 出 reason/tag，用来区分「选择器没命中」与「编辑器拒绝」。**等待分两层，第二层是关键**：① 外层只等 webview 的 `dom-ready`（能执行脚本即可，判据是 `getURL()` 非空；`isLoading()` 有「已加载完 / 还没开始加载」的歧义，不能单独用，且 attach 前会抛错）；② **内层由注入脚本自己用 `MutationObserver` 等输入框出现**（10s 上限），元素一出现立刻注入一次——`did-finish-load` 之后 React 往往还要几十到几百毫秒才画出输入框，那一刻注入必然落空（v0.10.1/v0.10.2 的 bug 就卡在这里）。全程只写一次、不重试：反复写会在渲染中抢写、也可能覆盖用户刚敲下的内容。每次「问 AI」会递增一个 token，旧的那轮在等待中被 `shouldAbort` 掐掉。

## 测试

vitest，**64 个测试文件、共 767 个用例**（2026-12 实测全绿），分两套环境：

```bash
npm test                        # 全部
npx vitest run tests/main       # 主进程：node 环境
npx vitest run tests/renderer   # 渲染层：jsdom 环境
```

- **纯函数 / 数据层**：store、shell 检测与解析、导入导出迁移、更新事件判定、多选范围与拖拽落点等都有单测。
- **IPC 层**：用 `vi.mock('electron')` 把 `ipcMain.handle` 注册的处理函数收进一个 Map 再直接调用（见 `tests/main/updater-ipc.test.ts`、`tests/main/scripts-ipc.test.ts`）。
- **组件测试**：`tests/renderer/**` 走 jsdom，`tests/renderer/jsdomShims.ts` 补齐了 jsdom 缺的 `matchMedia` 与带伪元素的 `getComputedStyle`（antd 会用到）。

## 实机验证（可选）

GUI 行为建议在真实应用里验证。带远程调试端口启动，然后用 CDP 驱动：

```bash
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS npm run dev -- --noSandbox --remoteDebuggingPort=9333
```

要点：

- 用浏览器级 WebSocket（`ws://127.0.0.1:9333/devtools/browser/<id>`）→ `Target.getTargets` → `Target.attachToTarget` → `Runtime.evaluate`。
- 渲染层终端用的是 xterm 的 **DOM renderer**，`.xterm-rows > div` 能读到终端文本（**只有视口，没有 scrollback**）；要拿完整输出更适合直接订阅 `window.api.pty.onData()`。
- **直接调 `window.api.pty.start()` 起的会话不会出现在终端面板里**（面板由渲染层 store 添加），所以「验证脚本真的执行了」应让脚本自己写一个副作用文件，或走 UI 点击。
- ⚠️ **遗留的 Electron 进程会让新实例启动即退出**（拿不到 `app.requestSingleInstanceLock()` 就 `app.quit()`），日志表现为只打印到 `DevTools listening on ...` 就结束。清理用：

  ```bash
  pgrep -fl "easy-ops/node_modules/electron" | awk '{print $1}' | xargs -r kill
  ```

## 构建与发布

### 应用图标

几何的单一来源是 `scripts/gen-app-icon.mjs`，三平台产物用 `node scripts/build-icons.mjs` 一次生成：

```bash
node scripts/build-icons.mjs
```

- 图形含义：宝石蓝（`#2F6BDE`）圆角方底上后方两张叠放的脚本卡片 + 前景薄荷绿运行卡 + 深色终端提示符 `>_`（表达「脚本收纳 + 在终端一键运行」，不用 ▶ 以免像播放器；蓝底保证深浅壁纸/任务栏下卡片轮廓一致清晰）
- 四类产物在**任意操作系统**都能一次生成：`build/icon.png`（1024 主图）、`build/icons/`（16–512 各档 hicolor PNG 集，`linux.icon` 实际指向它，每次同步由 `render(size)` 重新生成）、`build/icon.icns`（macOS，纯 JS `encodeIcns` 把各档原生渲染 PNG 打包成现代 ICNS PNG 块，不再依赖 macOS `iconutil`）、`build/icon.ico`（Windows，用 electron-builder 自带的转换器生成；若转换器未返回产物脚本会直接报错退出）。`tests/main/appIcon.test.ts` 含 `.icns` 头长度与 PNG 块结构契约测试
- 主体按 **Apple 生产模板网格**留白：1024 画布里主体 824×824、四周各 100px、圆角约为主体宽的 22.5%。留白数字出自 Apple Design Resources 的 macOS App Icon 模板（HIG 正文只写 1024×1024，并让人去用那份模板）。**没有这圈留白，图标在 Dock / Finder / 启动台里会比系统应用大一圈** —— 系统按画布对齐所有图标，主体占比越高看起来越大
- 未走 App Store 的分层 `.icon`（Icon Composer）流程，macOS 不会替我们施加圆角遮罩，所以圆角和留白都得自己烤进 `.icns`
- dev 下由主进程 `applyAppIcon` 补设（macOS 走 `app.dock.setIcon`，其余 `BrowserWindow.setIcon`）；打包后不需要，各平台用自己那份资源

- **AppImageHub 详情页展示图（AppStream `metainfo`）**：AppImageHub 详情页默认放它测试机自拍的截图；若 AppDir 内有 `usr/share/metainfo/*.metainfo.xml` 或 `*.appdata.xml`，它优先取其中 `<screenshots><screenshot type="default"><image>` 的 https 地址作为页面展示图（见官方 `code/worker.sh`）。我们经 `electron-builder.yml` 的 **`linux.extraFiles`**（落点 `appOutDir/usr/share/metainfo/`，随后被 `AppImageTarget` 整个拷进 AppDir 根）放入 `build/appimage/metainfo/scriptman.metainfo.xml`，图片指向仓库 `master` 上的英文 README 展示图 `docs/assets/scriptman-screenshot-en.png`。
  - **后缀刻意用 `.metainfo.xml` 不用 `.appdata.xml`**：官方只对 `*appdata.xml` 跑 `appstreamcli validate-tree`（`appdir-lint.sh` 中 `fatal`）和 `appstreamcli convert`，`.metainfo.xml` 只走 `xmlstarlet` 读截图与 `<project_license>`，不会引入新的 AppImageHub 校验失败面。
  - 想让 AppImageHub 更新展示图，须先让包含新 metainfo 的版本发布（AppDir 里才会有它），重测收录条目后生成的 `apps/EasyOps.md` 就会带上自定义截图；仅改仓库 PNG 本身则要求 `master` 已推送（raw URL 才指向新图）。契约测试见 `tests/main/appImageMetainfo.test.ts`。

### 本地打包

```bash
npm run build:mac    # dmg + zip（Intel + Apple Silicon）
npm run build:win    # nsis + zip
npm run build:linux  # AppImage + deb + rpm + flatpak(flatpak 目标需本机已安装 flatpak 与 flatpak-builder)
```

打包配置见 `electron-builder.yml`：`appId: com.scriptman.app`（Windows 原地升级靠钉住旧值的 `nsis.guid` 兼容），对外 `productName: Scriptman`，产物名 `Scriptman-<version>-<arch>.<ext>`（Windows 为 `Scriptman-Setup-<version>-<arch>.<ext>`），**已把 `node-pty` 加入 `asarUnpack`**（原生模块必须在 asar 外，且经 `electron-builder install-app-deps` 重建）。

> ⚠️ 在 Intel 机器上跑过 `build:mac` 后，node-pty 会被重建成 arm64（mac target 含双架构，后写者赢），本地 dev 终端会报 `posix_spawnp failed.`。重跑 `npx electron-builder install-app-deps` 即可恢复。

### GitHub Actions

`.github/workflows/release.yml`：先跑 `test` job（Linux 上 `npm test`）并创建**草稿 Release**（`draft: true`），再三平台矩阵构建。推送 `v*` 标签触发，也支持 `workflow_dispatch` 手动触发（留空版本号会以 GitHub 最新正式 Release tag 为基线生成 `<版本>-rc.<run>` 的预发布，不污染正式更新通道）。每个构建 job 会先把 package.json 版本同步为 tag 版本（`npm version <version> --allow-same-version`），**发版只须打 tag，本地不需要先手动改版本号**；产物上传到草稿 Release（`electron-builder.yml` 里 `releaseType: draft`）。

发布前有一个独立的 `verify-release` 终检：在草稿 Release 上断言三个平台的更新清单（`latest-mac.yml` / `latest.yml` / `latest-linux.yml`）都已上传，**并用 `gh api`（带鉴权）逐个核对清单里引用的每个安装包与 blockmap 都真的在 Release 资产中且可下载** —— 草稿资产的匿名下载链接在转正前会 404，不能匿名 curl。全部通过后由最后一步 `gh release edit --draft=false` 把草稿一次性转正，任何平台构建失败都不会产生公开的残缺 latest Release。

> ⚠️ 历史抖动（2026-10-07 已加固）：GitHub 对 release assets 的读取存在最终一致性缓存，偶发瞬时为空（实测约 10%），曾致 `verify-release` 假红。已用 assets 单次拉全（名称与资产 id 同一快照）+ 退避重试（6 次 × 10s）消除；若仍见同类报错，先重跑该 job 再按真问题排查。

> ⚠️ 草稿发布约定：`electron-builder.yml` 的 `releaseType: draft` 只上传进草稿 Release（遇到已发布的同名 Release 会跳过上传并告警，保护已上线版本不被覆盖）。重跑超过 2 小时的失败 job 可保留 `EP_GH_IGNORE_TIME: 'true'`（workflow 已配置），防止转已发布态后触发发布器时间窗。

### 无签名自动更新的实现

整个链路**不使用任何代码签名证书**：

| 平台 | 方案 |
|------|------|
| Windows / Linux | 直接用 `electron-updater`（读 GitHub Release 的 `latest.yml` / `latest-linux.yml`，校验其中的 sha512） |
| macOS | 自研：下载新版本 zip → 按 `latest-mac.yml` 里的 sha512 校验完整性 → `ditto -x -k` 解压 → 替换 `.app` → `xattr` 去掉隔离属性 → 重启应用（`src/main/updater/mac.ts`） |

mac 链路的几个要点：

- **完整性校验**：下载器只保证传输不保证内容，所以 zip 落盘后按清单里的 sha512 逐字节核对，不匹配即丢弃并回退手动下载。
- **失败可见**：替换脚本在应用退出后才运行，失败无处上报 —— 它会把原因写进 `userData` 私有目录的 `easyops-update-error.log`，下次启动时读取并在设置面板提示（读取后立即清空内容）。等待退出超时按「用户在草稿确认框取消退出」处理，静默收工不写错误文件。检查更新直接拉取非 API 的 `releases/latest/download/latest-mac.yml`（避开 `api.github.com` 未认证 60 次/小时限流，且一次拿到版本与各 zip 的 sha512，下载阶段不重复拉清单）；替换脚本放在 `mkdtemp` 的 0700 私有目录里以 `0o700` 写入。
- **安装位置判断**：只对「位于 `/Applications` 且当前用户可写」的情况自动替换，其余情况回退打开下载页手动替换。
- **Gatekeeper 与隔离属性**：zip 由 Node 直接写盘、不经 LaunchServices，天然不带 quarantine 属性；`xattr` 只是双保险。对已放行过首次启动的无签名应用，自替换不会再次触发 Gatekeeper。

> macOS 不做签名就无法使用 Squirrel.Mac 的标准更新链路，所以这里自己实现替换逻辑。

Windows / Linux 链路上必须知道的一件事（`src/main/updater/win-linux.ts` + `linuxRelaunch.ts`）：

- **Linux 上不能交给 electron-updater 去拉起新版本**。它的 `quitAndInstall` 是「**先** spawn 新 AppImage（`detached` + `stdio: ignore`）、**再** `app.quit()`」。而桌面环境（Deepin 的 dde-application-manager、以及多数 systemd 桌面）会把每个 GUI 应用放进一个 transient unit 的 **cgroup**；应用一退，unit 变 `inactive`，systemd 按 `KillMode=control-group` 清场，把刚起来的新实例一起 SIGKILL —— 用户看到的就是「更新成功，但没有自动打开」。`detached` 只做 `setsid`（换 session），**换不了 cgroup**，所以躲不开。
  - 定性实验（不用跑 GUI）：`systemd-run --user --unit=t --collect sh -c 'setsid sleep 40 & echo started'`，unit 结束后 `pgrep -f "sleep 40"` 找不到，即子进程被一起收走。
  - 现行做法：调用公开的 `autoUpdater.install(false, false)`（同步换文件并返回布尔结果、不内部调 `app.quit()`、不自己 spawn；AppImage 的 AppRun 见到 `APPIMAGE_EXIT_AFTER_INSTALL` 不 exec 应用，deb/rpm 也不会走它自己的 `app.relaunch()`），换完后由我们自己把新版本交给 **user manager** 起独立 unit：`systemd-run --user --collect --no-block --unit=… --setenv=DISPLAY… <目标>`，旧 unit 死掉带不走它；`--setenv` 显式带上 `DISPLAY` / `XAUTHORITY` / `WAYLAND_DISPLAY`（user manager 的 env 不一定有）。**必须同步调用（`execFileSync`）**：systemd-run 自己也是本进程的子进程、同样在待清场的 cgroup 里，异步 spawn 有可能还没把「建 unit」的请求交给 systemd 就被一起杀掉。
  - 兜底：没有 `systemd-run` 或没有会话总线（非 systemd 发行版）时退回普通 detached spawn —— 那些环境本来就没有 cgroup 清场问题。
  - 目标路径与时机：仅 `install()` 返回 `true` 才拉起（失败不拉起旧版本）；AppImage 优先用 `appimage-filename-updated` 的新路径，同名原地覆盖不发该事件时回退 `process.env.APPIMAGE`（如用户把包改名为不含版本号的 `EasyOps.AppImage`）；deb/rpm 用 `app.getPath('exe')`。AppImage 的安装动作放在主进程 `will-quit` 执行（`update:install` IPC 只置标记并调 `app.quit()`，草稿确认框取消时调 `update:cancelInstall` 撤销），确保退出不再被 `beforeunload` 拦截后才换文件/拉起；**deb/rpm 走异步 `pkexec`（`spawn` 而非 electron-updater 的 `spawnSync`）并保持窗口展示「安装中」状态**，装完返回 `true` 后再正常 `app.quit()`，避免同步阻塞冻结主线程；`autoInstallOnAppQuit` 固定为 `false`，正常关窗不会静默装更新。
- **顺带仍会先 `app.releaseSingleInstanceLock()`**：新版本由另一个 unit 启动，时机不受我们控制，不该被单实例锁挡在门外。

### 发版前建议

建议先用 `workflow_dispatch` 留空版本号试跑（会生成 `<当前版本>-rc.<run>` 形式的预发布），确认 `verify-release` 通过后再打正式 tag。

## 技术栈与版本约束

| 项 | 版本 | 备注 |
|---|---|---|
| Electron | 37.x | 需求指定 |
| electron-vite | 4.0.1 | 内置 Electron 37 构建目标 |
| Vite | 5.4.x | 满足 electron-vite 4 的 `vite ^5` peer |
| React / react-dom | 18.2.x | 需求指定 |
| TypeScript | 5.x | 三进程统一 |
| Ant Design | 5.29.x | 主题切换走 `ConfigProvider`；注意 5.29 起 `Modal` 的 `destroyOnClose` 已废弃，用 `destroyOnHidden` |
| node-pty | 1.1.0 | 原生模块，需 `asarUnpack` + rebuild |
| @xterm/xterm | 5.5.0 | 配 `addon-fit` / `addon-web-links` |
| CodeMirror 6 | 6.x | `@uiw/react-codemirror` + `@codemirror/legacy-modes` 的 shell 模式 |
| electron-store | **8.2.0** | ⚠️ 必须 8.x（CJS）；11.x 是纯 ESM，与主进程 CJS 输出冲突 |
| electron-updater | 6.x | 仅 Windows / Linux |
| zustand | 5.x | 渲染层状态 |

## 真机回归清单

以下路径依赖真实操作系统行为，CI 与单测覆盖不到；发版前建议按需抽验：

- macOS 应用内更新全链路：下载 → sha512 校验 → `ditto` 解压 → 替换 `.app` → `xattr` → 重启（`src/main/updater/mac.ts`）。
- Windows / Linux 的应用内更新动作（三个更新清单已随每个 Release 正常产出，可随时验证端到端）。
- Windows 下 Git Bash / WSL 的实际行为，以及自定义 shell 带 `args: ['-i']` 在各平台的差异。
- 三平台产物的首次安装体验（macOS 未签名时的 Gatekeeper 放行等）。
- 最大化终端后把鼠标停在「关闭此终端」按钮上：**不应出现界面抖动或滚动条**。浮层伸出视口 → 根元素冒出占宽 8px 的滚动条 → 视口客户区变窄 → `fixed inset:0` 的最大化终端跟着变窄 → xterm refit，这条链在沙箱里测不到（headless 用悬浮滚动条，不占宽），只能在真机抽验；`theme.css` 的 `html, body { overflow: hidden }` 就是为掐断它。
- 网页面板四件事（`webview` 在沙箱里起不来，单测只能覆盖到 DOM 层）：① 面板能加载站点首页；② 登录后**完全退出再启动**仍免登录（验证 `persist:scriptman-web-<id>` 分区真的落盘）；③ 两个站点登录不同账号后互不串；④ 折叠再展开**不应重新加载页面**（`everOpened` 之后只 `display:none`，若出现白屏重载说明这条退化了）。
- 「问 AI」的自动填入只能真机验：点卡片上的 AI 图标后，文本是否真的进了站点输入框。没进就看 devtools 控制台的 `[EasyOps] 自动填入未生效: <reason> <tag>`——`not-found` 说明候选选择器全没命中（站点结构变了），`bad-response` 说明 `executeJavaScript` 没拿到返回值，其余是编辑器拒绝写入。
