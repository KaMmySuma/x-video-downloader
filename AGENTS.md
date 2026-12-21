# AGENTS.md

本文件供其他 Agent 快速掌握本仓库状态。修改代码后请同步更新本文件。

---

## 一、项目速览

| 项 | 内容 |
| --- | --- |
| 项目 | X / Twitter 视频下载器（Tampermonkey 油猴脚本） |
| 仓库 | https://github.com/KaMmySuma/x-video-downloader （Public，`main` 分支） |
| 发布页 | GreasyFork：https://greasyfork.org/zh-CN/scripts/612116 （脚本 ID `612116`，更新地址 `https://update.greasyfork.org/scripts/612116/<脚本名>.user.js`；脚本头 `@updateURL` / `@downloadURL` 已指向该地址，Tampermonkey 从 GreasyFork 自动更新） |
| 当前版本 | v0.1.1 |
| 形态 | 单文件油猴脚本，无构建、无依赖、无打包，`@grant none`，`@run-at document-start`，运行在页面主世界 |
| 作者 / 许可 | KaMmy / MIT |
| 适配环境 | 新版 X 前端（x.com / twitter.com），Chrome + Tampermonkey 5.x |

**核心功能**

1. 普通视频：在播放器控件栏（进度条下方按钮行）注入「下载」按钮 + `▾` 清晰度菜单，下载最高画质 MP4，可复制直链。
2. GIF 动图：X 以 `<video>` 播放 `tweet_video/<token>.mp4`，没有进度条/右侧按钮组；在 GIF 上**右键**弹出自定义菜单「保存 GIF / 复制 GIF 直链」。
3. 下载：流式读取 → `Blob` → `<a download>`，底部 toast 显示进度与结果；文件命名 `@用户名_推文ID[_序号]_分辨率.mp4`，GIF 为 `@用户名_推文ID[_序号]_gif.mp4`。

**设计边界（不要越界）**

- GIF 右键只接管落在 GIF 播放器遮罩 `[data-press-control]` 内的 `contextmenu`，其它区域一律放行，不影响 X 原生右键菜单。
- 不处理未登录页面底部悬浮 CTA 条的点击遮挡问题，不属于本插件职责。
- GIF 不做 mp4→gif 转码，直接保存 X 提供的 MP4。
- GIF 不放进控件栏，也不加悬浮按钮，只保留右键菜单。

---

## 二、开发规范

1. **单文件零依赖**：所有代码在 `x-video-downloader.user.js`，不引第三方库/CDN，不加 `@grant`。
2. **语法检查**：每次修改后执行 `node --check x-video-downloader.user.js`。
3. **版本号（SemVer）**：新功能 `feat` → minor，修复 `fix` → patch；发版同步三处：脚本头 `@version`、README「更新日志」、`AGENTS.md`「项目速览」。
4. **提交与发版必须经用户授权（强制）**：`git commit`、`git push`、打 tag、发版、更新 Tampermonkey 已安装脚本，只能由用户授权后进行或由用户本人执行；Agent 禁止自行提交、推送、发版。改完文件后停下并告知用户改动内容，等待确认；未获授权时允许保留未提交改动。
5. **提交信息**（获授权后）：`feat:` / `fix:` / `revert:` / `docs:` 前缀 + 摘要；优先新增提交，不 `--amend`、不 `push --force`。
6. **样式隔离**：注入的 class 一律 `xvdl-` 前缀；菜单挂 `document.body` 并用 `position: fixed` 定位；按钮事件成对阻止 `pointerdown/mousedown/pointerup/mouseup/touchstart/click` 冒泡。
7. **DOM 定位**：只依赖稳定锚点（`[data-press-control]`、文本 `GIF`、`@container/controls`）；结构不完整时返回 `null` 等下次扫描，不猜位置。
8. **数据捕获**：`fetch` 拦截不限 `content-type`，按文本 `video_info` 预筛后再 `JSON.parse`。
9. **验证**：自动化检查只做重载、命中测试、菜单与数据检查；真实鼠标点击与下载由用户验证，不批量触发真实下载。
10. **文档入库脱敏**：不写入本机环境信息（代理地址与端口、调试端口与浏览器配置、本地路径、凭据与账号令牌等）。

---

## 三、文件地图

```
x-video-downloader/
├─ x-video-downloader.user.js       油猴脚本，唯一代码文件
├─ README.md                        面向用户：功能、安装、使用、工作原理、兼容性、更新日志
├─ LICENSE                          MIT
├─ .gitignore                       node_modules/、*.log、.DS_Store、Thumbs.db
└─ AGENTS.md                        本文件
```

`x-video-downloader.user.js` 内部按 `/* ==== 标题 ==== */` 分节：

| 分节 | 作用 |
| --- | --- |
| 数据存储 | `mediaStore`（mediaId/thumb token → record）、`tweetMedia`（tweetId → record[]）、`extractMediaId`（支持数字 id 与字母数字 token）、`addMedia`、`walkJson`（递归找带 `video_info.variants` 的对象） |
| 网络拦截 | 劫持 `window.fetch` 与 `XMLHttpRequest`，命中 `/graphql/` 且非 `viewer_context` 时 `ingestText` |
| 首屏 SSR 数据 | `Object.defineProperty(window, '$_TSR', {get,set})` 在 document-start 拦截赋值保留引用；`ingestTsr()` 递归扫描其中的字符串，双重 `JSON.parse` 后交给 `walkJson` |
| 样式 | 全部 CSS 字符串（`.xvdl-wrap` 基础 / `.xvdl-bar` 控件栏 / `.xvdl-overlay` 兜底 / `.xvdl-menu` / `.xvdl-ctx` / `.xvdl-toasts` / `@container controls` 窄屏隐藏文字） |
| 提示条 | `toast()`、`fmtBytes`、`sanitizeName`、`buildFileName` |
| 下载 | `saveBlob`、`downloadVariant(rec, variant, filenameOverride)` |
| 记录解析 | `enrichFromArticle`、`resolveRecord(video, article)`：poster mediaId → `mediaStore`，回退推文链接 status ID → `tweetMedia` |
| 界面注入 | `closeMenus` / `armMenuDismiss`（点外部、Esc、再次右键、滚动、缩放关闭）、`openMenu`（清晰度菜单） |
| GIF 右键保存 | `getGifInfo`（识别 `video.twimg.com/tweet_video/<token>.mp4` 或 `tweet_video_thumb/<token>`）、`gifFromArticle`、`resolveGifRecord`、`buildGifFileName`、`openGifMenu`、`onDocContextMenu`（document 捕获阶段监听并 `stopImmediatePropagation`） |
| 宿主查找与挂载 | `findHost(box)`（控件栏两种布局）、`attach(video)`、`scan()`（先 `ingestTsr()` 再遍历 `article video`）、`scheduleScan`（60ms 防抖）、`start()`（注入样式 + MutationObserver + `popstate` + 2.5s 轮询） |

---

## 四、关键实现与页面结构

### 1. 数据来源（两条路径）

- **SPA 内加载**（时间线滚动、站内跳转）：`api.x.com/graphql/*`（含流式响应）→ fetch/XHR 拦截。
- **登录态首屏**：服务端渲染（TanStack Start）。数据内联在 HTML 流式脚本里并挂到 `window.$_TSR`，脚本执行完自删节点并 `delete self.$_TSR`，不发推文 GraphQL 请求。数据形如 `ref.router.dehydratedData.messagesBeforeDehydration[n].result.value`，是「JSON 字符串里再套 JSON 文本」的双重编码，解析后结构与 GraphQL 的 `tweet_result_by_rest_id` 一致。
- 统一提取：`video_info.variants` 中 `video/mp4` 条目（带 `bitrate`），按码率/分辨率降序；`mediaId = id_str`，并把 `media_url_https` 里的 thumb token 作为别名一起写进 `mediaStore`（GIF 的 poster token 与数字 id_str 不同）。
- 直链说明：播放器用 HLS（`.m3u8` + `.m4s`）；`.../vid/avc1/0/0/...mp4` 只是初始化段，不是完整视频，不要用。

### 2. 播放器 DOM（普通视频）

```
box  div.relative.isolate.z-0.flex.aspect-video...      ← video.parentElement
 ├─ video
 └─ div[data-press-control]                              ← 遮罩根节点
     ├─ button[aria-label=暂停]（整块可点，z-0）
     └─ div.pointer-events-none.absolute.inset-0
         └─ 底部渐变条
             └─ div.group/controls.@container/controls
                 ├─ div.group/scrubber（进度条行）
                 └─ row（div.flex.min-h-10...，进度条下方按钮行）
```

控件栏**仅在鼠标移入时由 React 挂载**，移开或播放中无操作会卸载（按钮随之显隐）。`findHost` 兼容两种右侧组布局：

- 布局 A（未登录常见）：`row = [左组, 右组]`，右组 = `[时间显示, div.flex 按钮容器(静音/设置/画中画/全屏)]` → 插在按钮容器之前（时间之后）。
- 布局 B（登录态窄播放器常见）：右组 = `[设置, 画中画, 展开, 全屏]` 直接排列（时间、静音在左组）→ 插在右组最前。
- 判定规则：`row.children.length >= 2` 且右组内必须有 `button`，否则返回 `null` 等下次扫描；`attach` 会清理挂错位置的残留 `.xvdl-wrap`。
- 页面完全没有 `[data-press-control]` 时走 `.xvdl-overlay` 兜底（右上角胶囊）。

### 3. GIF 动图

- 不是 `<img>`：`<video src="https://video.twimg.com/tweet_video/<token>.mp4" poster="https://pbs.twimg.com/tweet_video_thumb/<token>?format=webp&name=large">`，无 controls、muted。
- 底部栏不同：没有进度条和右侧按钮组，只有左下角 `[暂停(24×24)] + [GIF 角标(34×24)]`。因此 `findHost` 返回 `null`，GIF 不走控件栏逻辑。
- 右键：`onDocContextMenu` 注册在 `document` 捕获阶段（早于 React 根节点监听），命中 `[data-press-control]` 内的 GIF 才 `preventDefault + stopPropagation + stopImmediatePropagation`，弹出 `.xvdl-menu.xvdl-ctx`；直链优先 `resolveGifRecord`（接口/SSR 数据），取不到回退 `video.src`。

---

## 五、发布与安装流程（仅限用户授权后执行）

> 第 2 步起的提交、推送、发版与更新 Tampermonkey 动作，必须先获得用户明确授权，或由用户本人执行；未授权时只做第 1 步。

1. 改代码 → `node --check x-video-downloader.user.js` → 改 `@version`、README 更新日志、本文件「项目速览」。
2. `git add` + `git commit`（前缀规范见「开发规范」）。
3. 推送到 `origin main`：使用有推送权限的 GitHub 凭据（凭据只在本机使用，不写入 remote URL、脚本或仓库文件）。
4. 同步 GreasyFork（脚本 ID `612116`，由用户操作或授权后执行）：发版后把新版本同步到 GreasyFork。脚本头 `@updateURL` / `@downloadURL` 指向 GreasyFork 更新地址 `https://update.greasyfork.org/scripts/612116/X%20%20Twitter%20%E8%A7%86%E9%A2%91%E4%B8%8B%E8%BD%BD%E5%99%A8.user.js`，Tampermonkey 的自动更新以 GreasyFork 为准；GreasyFork 脚本页描述与 README 保持一致，README 顶部徽章通过 shields.io 实时读取 GreasyFork 数据（`greasyfork/v|dt|dd|rating-count|l/<id>`），无需手动更新。
5. 更新 Tampermonkey 中已安装的脚本：打开上述 GreasyFork 更新地址（或 GitHub raw 地址 `https://raw.githubusercontent.com/KaMmySuma/x-video-downloader/main/x-video-downloader.user.js`），Tampermonkey 会弹出安装确认页；**先核对页面显示的版本号**，再点 `安装 / 重新安装 / 更新 / 降级`，随后关闭确认页与临时标签页。CDN 可能短时返回旧版本，可用固定提交的 jsDelivr 地址 `https://cdn.jsdelivr.net/gh/KaMmySuma/x-video-downloader@<commit-sha>/x-video-downloader.user.js` 绕过；不要在存在多个旧确认页时盲点按钮。
6. 验证：刷新 X 页面，确认脚本注入与功能正常（见「六、验证清单」）。
7. 清理临时文件，保持工作树干净；仓库内不保留调试脚本。

---

## 六、验证清单

- 注入：`window.__XVDL_LOADED__ === true`；`#xvdl-style` 存在。
- 普通视频（登录/未登录各一次）：鼠标移到视频上 → `document.querySelector('.xvdl-wrap.xvdl-bar')` 存在、父节点为右侧按钮组、顺序符合预期；`document.elementFromPoint(按钮中心)` 命中 `.xvdl-btn` 自身；点 `▾` 出现 `.xvdl-menu` 且列出清晰度（证明数据捕获成功，不必点下载）。
- GIF：`.xvdl-wrap.xvdl-gif` 不存在；对 GIF 遮罩按钮派发 `contextmenu` → `defaultPrevented === true`、`.xvdl-menu.xvdl-ctx` 含「保存 GIF / 复制 GIF 直链」；Esc / 外部点击关闭；对非 GIF 区域派发 `contextmenu` 不受影响。
- 下载文件：用 `ffprobe` 校验格式与时长；测试产生的下载文件告知用户，不擅自删除用户文件。
- 自动化检查可在已打开 X 页面的浏览器标签页中通过 DevTools 协议（CDP）执行 `Runtime.evaluate` 完成（环境配置不入库）。

---

## 七、已知坑与约束

- Chrome 138+ 默认关闭扩展「允许运行用户脚本」，未开启时 Tampermonkey 后台 `chrome.userScripts` 为 `undefined`，脚本不会注入。
- 未登录页面底部悬浮 CTA 条的装饰渐变层（`aside.fixed > div[aria-hidden]`）会挡住控件栏整行点击（包括原生静音/设置/全屏），这是 X 页面自身布局问题，不处理。
- 控件栏半渲染时 `row` 可能只有左组，`findHost` 的 `row.children.length >= 2` 校验不能删，否则会误插到暂停按钮旁。
- GIF 的 `contextmenu` 必须挂在 `document` 捕获阶段并 `stopImmediatePropagation`；挂在播放器容器上会被 React 根节点捕获监听抢先，触发 X 自身处理器报错（`Cannot read properties of null (reading 'e')`）。
- `fetch` 拦截不要加 `content-type: json` 过滤；SSR 数据在 `window.$_TSR` 被 `delete` 前必须已保存引用。
- 文件下载先整段读入内存再保存，超大视频占用内存；GIF 只有一条 MP4 直链，无清晰度可选。

---

## 八、可改进方向

- GIF 多清晰度（目前仅一条 MP4）。
- 大视频分片/流式写盘（现为内存 Blob）。
- X 改版时优先排查：`[data-press-control]` 内控件栏结构、`$_TSR` 拦截是否仍生效、`tweet_video` 直链形式是否变化。
