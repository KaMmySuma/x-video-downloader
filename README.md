# X / Twitter 视频下载器

[![GreasyFork 版本](https://img.shields.io/greasyfork/v/612116?label=greasyfork)](https://greasyfork.org/zh-CN/scripts/612116)
[![总安装量](https://img.shields.io/greasyfork/dt/612116)](https://greasyfork.org/zh-CN/scripts/612116)
[![每日安装量](https://img.shields.io/greasyfork/dd/612116)](https://greasyfork.org/zh-CN/scripts/612116)
[![评分](https://img.shields.io/greasyfork/rating-count/612116)](https://greasyfork.org/zh-CN/scripts/612116)
[![License](https://img.shields.io/greasyfork/l/612116)](https://greasyfork.org/zh-CN/scripts/612116)

一个用于 X（Twitter）的油猴脚本：在推文视频播放器的控件栏里加一个「下载」按钮，一键把视频以最高画质 MP4 保存到本地。

> 适用于新版 X 前端（x.com）。Chrome 159 + Tampermonkey 5.5.1 实测通过。

## 功能特性

- **一键下载最高画质**：点击控件栏里的「下载」按钮，直接保存该视频码率最高的 MP4。
- **多档清晰度可选**：点击旁边的 `▾` 打开清晰度菜单（如 1920×1080 / 1280×720 / 640×360 / 480×270，含码率），也可以「复制视频直链」。
- **GIF 右键保存**：X 的动图（animated GIF）实际以 `<video>` 播放 MP4，且没有进度条/右侧按钮组，因此不显示悬浮按钮；在 GIF 上点右键弹出菜单，可「保存 GIF」或「复制 GIF 直链」，文件保存为 `@用户名_推文ID_gif.mp4`（源即为 MP4，不做转码）。
- **原生控件栏融合**：按钮位于进度条下方那行按钮组里（布局 A：时间显示之后、静音按钮之前；布局 B：右侧按钮组最前、设置按钮之前），与原生按钮同高、透明底、悬停高亮，随播放器控件一起显隐；窄播放器下自动只显示图标。
- **下载进度提示**：底部提示条实时显示下载百分比与已下载大小，完成后显示文件名与大小。
- **自动匹配视频**：通过视频海报里的 mediaId 与接口数据一一对应，引用推文、同一条推文多个视频都能正确匹配。
- **文件命名**：`@用户名_推文ID_分辨率.mp4`（同推文多个视频追加序号）。
- **兜底模式**：遇到非新版控件栏结构的页面时，自动退回视频右上角的胶囊按钮。
- **自动更新**：脚本头 `@updateURL` / `@downloadURL` 指向 GreasyFork 更新地址，Tampermonkey 会自动从 GreasyFork 检查并更新到最新版。

## 安装

1. 安装 [Tampermonkey](https://www.tampermonkey.net/) 扩展。
2. **Chrome 138+ 需要额外开启开关**：打开 `chrome://extensions` → 找到「篡改猴 / Tampermonkey」→ 详情 → 打开 **「允许运行用户脚本」**。否则脚本不会注入，后台 `chrome.userScripts` 为 `undefined`。
3. 任选一种方式安装脚本：
   - **GreasyFork**：打开脚本主页 <https://greasyfork.org/zh-CN/scripts/612116> 点击安装；或直接打开 GreasyFork 更新地址（始终指向最新版）：
     <https://update.greasyfork.org/scripts/612116/X%20%20Twitter%20%E8%A7%86%E9%A2%91%E4%B8%8B%E8%BD%BD%E5%99%A8.user.js>
   - **GitHub**：打开本仓库的 raw 地址，Tampermonkey 会自动弹出安装页：
     <https://raw.githubusercontent.com/KaMmySuma/x-video-downloader/main/x-video-downloader.user.js>
   - 或在 Tampermonkey 管理面板 → 实用工具 → 从 URL 安装，粘贴上面的链接。
   - 或把 `x-video-downloader.user.js` 拖进 Chrome 窗口。
4. 刷新任意 X 推文页面。

## 使用

1. 把鼠标移到视频上，播放器控件栏出现。
2. 点击控件栏里的 **下载** 按钮：直接下载最高画质 MP4。
3. 点击 **▾**：弹出清晰度菜单，选择任意一档下载，或「复制视频直链」。

说明：

- 按钮在播放器控件栏内，跟随控件栏一起显隐（播放中控件自动隐藏时按钮也隐藏；暂停时控件常驻，按钮常驻）。移动鼠标到按钮上点击即可。
- GIF 动图在播放器左下角只有「暂停 + GIF 角标」，没有控件栏按钮行，所以不显示下载按钮：直接在 GIF 上**点右键**，选择「保存 GIF」或「复制 GIF 直链」。
- 安装或更新脚本后需要刷新页面，脚本才能捕获到接口数据；如果打开页面很久后才安装脚本，点击时会提示「未捕获到该视频的地址，请刷新页面后重试」。

## 工作原理

- 新版 X 播放器使用 HLS 分段流（`.m3u8` + `.m4s`），`.../vid/avc1/0/0/...mp4` 这类地址只返回初始化段，并不是完整视频。
- 完整视频的直链在推文数据里：`video_info.variants` 中的 `video/mp4` 条目（带 `bitrate`）。数据来源有两条路径：
  - **SPA 内加载**（时间线滚动、站内跳转）：`api.x.com/graphql/*` 响应（含流式响应），脚本在 `document-start` 劫持 `fetch` 与 `XMLHttpRequest`，对 `/graphql/` 响应按文本做 `video_info` 预筛后解析。
  - **登录态首屏**：页面由服务端直出（TanStack Start），视频数据内联在 HTML 的流式脚本里并挂到 `window.$_TSR`，脚本执行完会自删节点并 `delete self.$_TSR`，不发推文 GraphQL 请求。脚本在 `document-start` 拦截 `$_TSR` 的赋值以保留对象引用，再递归扫描其中形如 `{"data":{"tweet_result_by_rest_id":...}}` 的 JSON 字符串。
- 两种来源解析后统一提取 `mediaId → 各清晰度 MP4 直链` 的映射并缓存。
- 视频元素上的 `poster` 含有 `amplify_video_thumb/<mediaId>`，用它把页面上的视频与缓存记录对应起来；找不到时再退回用推文链接里的 status ID 匹配。
- 下载使用流式读取 + `Blob` + `<a download>` 保存到浏览器默认下载目录。

## 兼容性与限制

- 依赖新版 X 前端的控件栏 DOM 结构（`[data-press-control]` 内的 `@container/controls` 按钮行）；已兼容右侧按钮组的两种布局（`[时间, 按钮组容器]` 与 `[设置, 画中画, 展开, 全屏]` 直接排列），X 改版后可能需要适配，找不到时自动退回右上角按钮模式。
- 推文里的动图（animated GIF）同样以 MP4 形式下载。
- 视频先完整读入内存再保存，超长/超大视频会占用相应内存。
- 仅匹配 `https://x.com/*` 与 `https://twitter.com/*`，不在 iframe 中运行。

## 更新日志

### v0.1.1
- 脚本头 `@updateURL` / `@downloadURL` 改为 GreasyFork 更新地址，Tampermonkey 自动更新走 GreasyFork。
- README 顶部新增 GreasyFork 徽章（版本、总安装量、每日安装量、评分、License，shields.io 实时同步），安装章节新增 GreasyFork 入口。

### v0.1.0（初版）
- 普通视频：在播放器控件栏（进度条下方按钮行）注入「下载」按钮与清晰度菜单，一键保存最高画质 MP4，支持选择清晰度与复制直链。
- 数据捕获：拦截推文 GraphQL 响应，并适配登录态首屏 SSR 数据（`window.$_TSR`）。
- GIF 动图：右键弹出菜单，可「保存 GIF」或「复制 GIF 直链」。
- 下载进度提示、文件按 `@用户名_推文ID[_序号]_分辨率.mp4` 命名、窄播放器自适应、无控件栏结构时右上角按钮兜底。

## 许可证

[MIT](./LICENSE)
