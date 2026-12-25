# EasyOps shell 管理

简体中文 | [English](./README.en.md)

> 把散落在各处的 shell 脚本收进一个窗口，点一下就跑。

## 界面预览

![EasyOps 主界面](./docs/assets/easy-ops-screenshot.png)

## 它解决什么问题

平时用的 shell 脚本，有的躺在某个项目目录里，有的埋在终端历史里，有的写在笔记里。时间一长就记不住放在哪、参数是什么，想再跑一次得从头拼一遍。

EasyOps 把它们收进同一个窗口，按分组整理、随搜随用；想跑的时候点一下，脚本就在真正的交互式终端里跑起来。

## 核心功能

**管脚本**

多级分组、拖拽排序、按名称搜索；多个脚本以页签并行编辑，未保存的改动自动留存；每个脚本可指定自己的 shell（zsh / bash / WSL / Git Bash）。

**跑脚本**

真正的交互式终端——脚本能读你的输入，跑完也能接着敲命令。多个终端卡片并行，任一张都能最大化。

**问 AI**

终端下沿的可折叠网页区，预置 DeepSeek 与豆包，也能添加任意地址（内网工具页同样适用）；点卡片上的 AI 图标，脚本内容和最近输出会直接填进对话框。每个站点独立保存登录态，切换不用重登。

中英文界面（默认英文，可切换中文或跟随系统语言） · 配置一键备份恢复 · 应用内自动更新 · 深浅色主题 · macOS / Windows / Linux

## 下载

到 [Releases](https://github.com/bynow2code/easy-ops/releases/latest) 页面下载对应平台的安装包：

| 平台 | 文件 |
|------|------|
| macOS | `.dmg`（按 CPU 选择 Intel 或 Apple Silicon） |
| Windows | `EasyOps-Setup-<version>.exe` |
| Linux | `.AppImage` / `.deb` / `.rpm` |

> **应用未做代码签名**，首次打开需要手动放行：
> - **macOS**：到「系统设置 → 隐私与安全性」点「仍要打开」（macOS 15 起右键「打开」已不再能放行）；或执行 `xattr -dr com.apple.quarantine /Applications/EasyOps.app`。放行一次后，后续自动更新不会再被拦截
> - **Windows**：SmartScreen 提示中点「更多信息 → 仍要运行」

## 快速上手

1. **新建脚本**：点侧边栏顶部的 ＋ 新建分组；鼠标移到分组行上，点行尾的 ＋ 在该分组下新建脚本——名字先填，内容之后再写
2. **写内容**：选中脚本，在左侧下方的详情区直接编辑，按 `Cmd/Ctrl+S` 保存
3. **跑脚本**：鼠标移到脚本行上，点行尾的 ▶——右侧新增终端卡片并实时输出；跑完仍可继续敲命令，按 `Ctrl+C` 可中断脚本
4. **整理**：脚本行和分组行都能右键（复制 / 重命名 / 删除 / 新建子分组）；按住 `Cmd/Ctrl` 或 `Shift` 可多选，一次删多条。终端里选中文字按 `Ctrl+Shift+C`（macOS `Cmd+C`）复制

## 常见问题

**点了执行，终端迟迟没输出？**
交互式 shell 启动时要加载你的 `~/.zshrc` / `~/.bashrc`；rc 里有 nvm、oh-my-zsh 之类的重物时，冷启动最慢约 7 秒，等一下就好。

**没点保存就切走了，内容会丢吗？**
不会。未保存改动按脚本自动留存（页签上有橙点标记）；关闭带未保存改动的页签会先确认「保存更改 / 不保存 / 取消」，退出应用前也会提醒。

**更新是怎么装的？**
在「设置 → 更新」里下载完成后，点「重启并安装」才会安装：应用会先确认有没有未保存的脚本改动，然后退出、完成替换并自动重新打开（macOS 若装在不可写的位置或非 `/Applications` 目录，会打开下载页请你手动替换）。正常关窗退出不会静默安装更新。

**数据存在哪？想备份怎么办？**
拷走整个数据目录即备份：

| 平台 | 路径 |
|------|------|
| macOS | `~/Library/Application Support/easyops/` |
| Windows | `%APPDATA%\easyops\` |
| Linux | `~/.config/easyops/` |

## 开发

面向开发者的文档（架构、测试、打包发布等）见 [docs/DEVELOPMENT.md](./docs/DEVELOPMENT.md)。

## 许可证

[PolyForm Noncommercial License 1.0.0](./LICENSE)（仅限非商业用途）
