// ==UserScript==
// @name         X / Twitter 视频下载器
// @namespace    https://x.com/
// @version      0.1.1
// @description  在 X (Twitter) 播放器控件栏内添加「下载」按钮，一键保存最高画质 MP4 到本地，支持选择清晰度与复制直链；GIF 动图支持右键保存
// @author       KaMmy
// @license      MIT
// @homepageURL  https://github.com/KaMmySuma/x-video-downloader
// @supportURL   https://github.com/KaMmySuma/x-video-downloader/issues
// @updateURL    https://update.greasyfork.org/scripts/612116/X%20%20Twitter%20%E8%A7%86%E9%A2%91%E4%B8%8B%E8%BD%BD%E5%99%A8.user.js
// @downloadURL  https://update.greasyfork.org/scripts/612116/X%20%20Twitter%20%E8%A7%86%E9%A2%91%E4%B8%8B%E8%BD%BD%E5%99%A8.user.js
// @match        https://x.com/*
// @match        https://twitter.com/*
// @run-at       document-start
// @grant        none
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  if (window.__XVDL_LOADED__) return;
  window.__XVDL_LOADED__ = true;

  /* ============================ 数据存储 ============================ */

  const mediaStore = new Map(); // mediaId -> record
  const tweetMedia = new Map(); // tweetId -> [record]

  // 从缩略图/海报地址里取媒体标识：普通视频是数字 id，GIF 是字母数字混合的 token
  function extractMediaId(url) {
    if (!url) return null;
    const m = String(url).match(/(?:amplify_video_thumb|ext_tw_video_thumb|tweet_video_thumb)\/([A-Za-z0-9_-]+)/);
    return m ? m[1] : null;
  }

  function isTweetNode(o) {
    if (!o || typeof o !== 'object') return false;
    if (typeof o.rest_id !== 'string' || !/^\d+$/.test(o.rest_id)) return false;
    if (o.__typename === 'Tweet') return true;
    if (o.core && o.core.user_results) return true;
    if (Array.isArray(o.media_entities2)) return true;
    if (o.legacy && (typeof o.legacy.full_text === 'string' || (o.legacy.extended_entities && Array.isArray(o.legacy.extended_entities.media)))) return true;
    if (o.details && o.counts) return true;
    return false;
  }

  function getScreenName(t) {
    try {
      const u = t.core && t.core.user_results && t.core.user_results.result;
      return (u && u.core && u.core.screen_name) || (u && u.legacy && u.legacy.screen_name) || (t.legacy && t.legacy.user && t.legacy.user.screen_name) || null;
    } catch (e) { return null; }
  }

  function addMedia(m, ctx) {
    const vi = m.video_info;
    if (!vi || !Array.isArray(vi.variants)) return;

    const mp4s = [];
    for (const v of vi.variants) {
      if (!v || !v.url) continue;
      const isMp4 = v.content_type === 'video/mp4' || /\.mp4(\?|$)/.test(v.url);
      if (!isMp4) continue;
      const rm = v.url.match(/\/(\d{2,5})x(\d{2,5})\//);
      mp4s.push({
        url: v.url,
        bitrate: Number(v.bitrate) || 0,
        width: rm ? +rm[1] : 0,
        height: rm ? +rm[2] : 0,
        label: rm ? rm[1] + '×' + rm[2] : 'MP4',
      });
    }
    if (!mp4s.length) return;
    mp4s.sort((a, b) => (b.bitrate - a.bitrate) || (b.width * b.height - a.width * a.height));

    const thumbKey = extractMediaId(m.media_url_https);
    const mediaId = String(m.id_str || thumbKey || '');
    if (!mediaId) return;

    const prev = mediaStore.get(mediaId) || (thumbKey && mediaStore.get(thumbKey));
    const rec = {
      mediaId,
      tweetId: (ctx && ctx.tweetId) || (prev && prev.tweetId) || null,
      screenName: (ctx && ctx.screenName) || (prev && prev.screenName) || null,
      type: m.type || (prev && prev.type) || 'video',
      durationMs: vi.duration_millis || (prev && prev.durationMs) || 0,
      variants: mp4s,
    };
    mediaStore.set(mediaId, rec);
    // GIF 的海报是 tweet_video_thumb/<token>，与数字 id_str 不同，额外按 token 建别名便于从 poster 直接命中
    if (thumbKey && thumbKey !== mediaId) mediaStore.set(thumbKey, rec);

    if (rec.tweetId) {
      let list = tweetMedia.get(rec.tweetId);
      if (!list) tweetMedia.set(rec.tweetId, (list = []));
      const i = list.findIndex((x) => x.mediaId === mediaId);
      if (i >= 0) list[i] = rec; else list.push(rec);
    }
  }

  // 递归遍历接口 JSON，收集所有带 video_info 的媒体对象
  function walkJson(root) {
    const stack = [[root, null]];
    while (stack.length) {
      const [node, ctx] = stack.pop();
      if (!node || typeof node !== 'object') continue;
      if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) stack.push([node[i], ctx]);
        continue;
      }
      let cur = ctx;
      if (isTweetNode(node)) cur = { tweetId: node.rest_id, screenName: getScreenName(node) };
      if (node.video_info && Array.isArray(node.video_info.variants)) addMedia(node, cur);
      for (const k in node) {
        const v = node[k];
        if (v && typeof v === 'object') stack.push([v, cur]);
      }
    }
  }

  function isTweetApi(url) {
    return /\/graphql\//i.test(url) && !/viewer_context/i.test(url);
  }

  function ingestText(text) {
    if (!text || text.length < 200) return;
    if (text.indexOf('video_info') === -1) return; // 快速预筛，避免无谓解析
    try {
      if (text.charCodeAt(0) === 0x29) text = text.slice(text.indexOf('\n') + 1); // 去掉 )]}' 前缀
      walkJson(JSON.parse(text));
    } catch (e) { /* ignore */ }
  }

  /* ============================ 网络拦截 ============================ */

  // 1) fetch（含流式 GraphQL 响应：不限制 content-type，统一按文本做 video_info 预筛）
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (input, init) {
      const p = origFetch.apply(this, arguments);
      try {
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        if (isTweetApi(url)) {
          p.then((res) => {
            try {
              if (!res || !res.ok) return;
              res.clone().text().then(ingestText).catch(() => {});
            } catch (e) { /* ignore */ }
          }).catch(() => {});
        }
      } catch (e) { /* ignore */ }
      return p;
    };
  }

  // 2) XMLHttpRequest（兼容旧版前端）
  const XP = XMLHttpRequest.prototype;
  const xOpen = XP.open;
  const xSend = XP.send;
  XP.open = function (method, url) {
    try { this.__xvdlUrl = String(url); } catch (e) { /* ignore */ }
    return xOpen.apply(this, arguments);
  };
  XP.send = function () {
    try {
      const url = this.__xvdlUrl || '';
      if (isTweetApi(url)) {
        this.addEventListener('load', () => {
          try {
            if (this.responseType === '' || this.responseType === 'text') ingestText(this.responseText);
            else if (this.responseType === 'json') ingestText(JSON.stringify(this.response));
          } catch (e) { /* ignore */ }
        });
      }
    } catch (e) { /* ignore */ }
    return xSend.apply(this, arguments);
  };

  // 3) 首屏 SSR 数据：登录态页面由服务端直出，视频信息嵌在内联脚本里并挂在 window.$_TSR 上，
  //    脚本执行完会自删节点并 delete self.$_TSR。这里在 document-start 拦截赋值，留存对象引用。
  let tsrRef = null;
  try {
    Object.defineProperty(window, '$_TSR', {
      configurable: true,
      get() { return tsrRef; },
      set(v) { tsrRef = v; },
    });
  } catch (e) { /* ignore */ }

  const tsrStrings = new Set();
  function ingestTsr() {
    if (!tsrRef) return;
    const seen = new WeakSet();
    const stack = [[tsrRef, 0]];
    while (stack.length) {
      const [node, depth] = stack.pop();
      if (depth > 16) continue;
      if (typeof node === 'string') {
        if (node.length < 200 || node.length > 4000000 || node.indexOf('video_info') === -1) continue;
        if (tsrStrings.has(node)) continue;
        tsrStrings.add(node);
        try {
          let t = JSON.parse(node);
          if (typeof t === 'string') t = JSON.parse(t); // 双重编码：JSON 字符串里再套 JSON 文本
          if (t && typeof t === 'object') walkJson(t);
        } catch (e) { /* ignore */ }
        continue;
      }
      if (!node || typeof node !== 'object') continue;
      if (seen.has(node)) continue;
      seen.add(node);
      try {
        if (Array.isArray(node)) {
          for (let i = node.length - 1; i >= 0; i--) {
            const v = node[i];
            if (v && (typeof v === 'object' || typeof v === 'string')) stack.push([v, depth + 1]);
          }
        } else {
          for (const k in node) {
            let v;
            try { v = node[k]; } catch (e) { continue; }
            if (v && (typeof v === 'object' || typeof v === 'string')) stack.push([v, depth + 1]);
          }
        }
      } catch (e) { /* ignore */ }
    }
  }

  /* ============================ 样式 ============================ */

  const CSS = `
.xvdl-wrap{display:flex;align-items:center;flex:none;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;line-height:1;direction:ltr;white-space:nowrap}
.xvdl-btn,.xvdl-caret{appearance:none;-webkit-appearance:none;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;margin:0;border:none;outline:none;background:transparent;color:#fff;cursor:pointer;text-transform:none;letter-spacing:normal;font-family:inherit;padding:0;transition:background-color .15s,transform .1s,opacity .15s;-webkit-tap-highlight-color:transparent}
.xvdl-btn:active,.xvdl-caret:active{transform:scale(.94)}
.xvdl-btn:focus-visible,.xvdl-caret:focus-visible{outline:2px solid #1d9bf0;outline-offset:-2px}
/* —— 控件栏模式：与播放器原生图标按钮同高 36px、透明底 —— */
.xvdl-wrap.xvdl-bar .xvdl-btn{height:36px;padding:0 8px 0 9px;border-radius:9999px;gap:5px;font-size:13px;font-weight:600;color:#fff}
.xvdl-wrap.xvdl-bar .xvdl-btn svg{width:18px;height:18px;flex:none}
.xvdl-wrap.xvdl-bar .xvdl-caret{height:36px;width:22px;border-radius:9999px;color:rgba(255,255,255,.92)}
.xvdl-wrap.xvdl-bar .xvdl-caret svg{width:14px;height:14px;flex:none}
.xvdl-wrap.xvdl-bar .xvdl-btn:hover,.xvdl-wrap.xvdl-bar .xvdl-caret:hover{background:rgba(255,255,255,.16)}
/* —— 兜底模式：找不到控件栏时，仍用右上角胶囊按钮 —— */
.xvdl-wrap.xvdl-overlay{position:absolute;top:8px;right:8px;z-index:30;gap:4px}
.xvdl-wrap.xvdl-overlay .xvdl-btn{height:32px;padding:0 12px 0 9px;border-radius:9999px;gap:6px;font-size:13px;font-weight:600;background:rgba(0,0,0,.72);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);box-shadow:0 2px 8px rgba(0,0,0,.35);opacity:.88}
.xvdl-wrap.xvdl-overlay .xvdl-btn svg{width:15px;height:15px;flex:none}
.xvdl-wrap.xvdl-overlay .xvdl-btn:hover{background:#1d9bf0;opacity:1}
.xvdl-wrap.xvdl-overlay .xvdl-caret{height:32px;width:26px;border-radius:9999px;background:rgba(0,0,0,.72);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);box-shadow:0 2px 8px rgba(0,0,0,.35);opacity:.88}
.xvdl-wrap.xvdl-overlay .xvdl-caret svg{width:13px;height:13px;flex:none}
.xvdl-wrap.xvdl-overlay .xvdl-caret:hover{background:#1d9bf0;opacity:1}
/* 播放器很窄时只保留图标 */
@container controls (max-width: 430px){
  .xvdl-wrap.xvdl-bar .xvdl-label{display:none}
  .xvdl-wrap.xvdl-bar .xvdl-btn{padding:0 7px}
}
.xvdl-menu{position:fixed;z-index:2147483646;min-width:200px;padding:6px;border-radius:14px;background:rgba(22,24,28,.97);box-shadow:0 8px 28px rgba(0,0,0,.5);color:#fff;font-size:13px;line-height:1.2;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;text-align:left;white-space:nowrap}
.xvdl-item{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:9px 10px;border-radius:9px;cursor:pointer;font-weight:600}
.xvdl-item:hover{background:rgba(29,155,240,.28)}
.xvdl-ctx{min-width:172px}
.xvdl-ctx .xvdl-item{padding:9px 12px}
.xvdl-dim{font-weight:400;color:rgba(255,255,255,.62);font-size:12px}
.xvdl-copy{border-top:1px solid rgba(255,255,255,.12);border-radius:0 0 9px 9px;margin-top:4px;padding-top:11px;font-weight:500;color:#8ecdf8;justify-content:center}
.xvdl-toasts{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:2147483647;display:flex;flex-direction:column;align-items:center;gap:8px;pointer-events:none;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
.xvdl-toast{max-width:80vw;padding:10px 16px;border-radius:9999px;background:rgba(15,20,25,.94);color:#fff;font-size:13px;line-height:1.35;box-shadow:0 6px 24px rgba(0,0,0,.4);word-break:break-all;text-align:center}
.xvdl-toast.xvdl-ok{background:rgba(0,120,70,.95)}
.xvdl-toast.xvdl-err{background:rgba(180,40,40,.95)}
`;

  function injectStyle() {
    const style = document.createElement('style');
    style.id = 'xvdl-style';
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);
  }

  /* ============================ 提示条 ============================ */

  let toastBox = null;
  function toast(msg, ms) {
    if (!toastBox || !toastBox.isConnected) {
      toastBox = document.createElement('div');
      toastBox.className = 'xvdl-toasts';
      (document.body || document.documentElement).appendChild(toastBox);
    }
    const el = document.createElement('div');
    el.className = 'xvdl-toast';
    el.textContent = msg;
    toastBox.appendChild(el);
    if (ms) setTimeout(() => el.remove(), ms);
    return el;
  }

  function fmtBytes(n) {
    if (!n && n !== 0) return '';
    const u = ['B', 'KB', 'MB', 'GB'];
    let i = 0;
    while (n >= 1024 && i < 3) { n /= 1024; i++; }
    return (i === 0 ? n : n.toFixed(n >= 100 ? 0 : 1)) + ' ' + u[i];
  }

  function sanitizeName(s) {
    return String(s).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120);
  }

  function buildFileName(rec, variant) {
    const list = (rec.tweetId && tweetMedia.get(rec.tweetId)) || [];
    const idx = list.findIndex((x) => x.mediaId === rec.mediaId);
    const multi = list.length > 1 && idx >= 0 ? '_' + (idx + 1) : '';
    const who = rec.screenName ? '@' + rec.screenName + '_' : '';
    const tid = rec.tweetId || rec.mediaId;
    return sanitizeName(`${who}${tid}${multi}_${variant.label}`) + '.mp4';
  }

  /* ============================ 下载 ============================ */

  function saveBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    (document.body || document.documentElement).appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 120000);
  }

  async function downloadVariant(rec, variant, filenameOverride) {
    const filename = filenameOverride || buildFileName(rec, variant);
    const tip = toast('正在下载 ' + filename + ' …', 0);
    try {
      const res = await origFetch(variant.url, { credentials: 'omit' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const total = Number(res.headers.get('content-length')) || 0;
      let blob;
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const chunks = [];
        let loaded = 0;
        let lastTick = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          loaded += value.length;
          const now = Date.now();
          if (now - lastTick > 120) {
            lastTick = now;
            const pct = total ? ' ' + Math.floor((loaded / total) * 100) + '%' : '';
            tip.textContent = '正在下载' + pct + ' (' + fmtBytes(loaded) + (total ? ' / ' + fmtBytes(total) : '') + ')';
          }
        }
        blob = new Blob(chunks, { type: 'video/mp4' });
      } else {
        blob = await res.blob();
      }
      if (!blob.size) throw new Error('空文件');
      saveBlob(blob, filename);
      tip.className = 'xvdl-toast xvdl-ok';
      tip.textContent = '已保存：' + filename + '（' + fmtBytes(blob.size) + '）';
      setTimeout(() => tip.remove(), 5000);
    } catch (err) {
      tip.className = 'xvdl-toast xvdl-err';
      tip.textContent = '下载失败：' + ((err && err.message) || err);
      setTimeout(() => tip.remove(), 6000);
    }
  }

  /* ============================ 记录解析 ============================ */

  // 首屏 SSR 数据里偶尔拿不到作者/推文 ID，用推文 DOM 里的链接补齐（仅用于文件命名）
  function enrichFromArticle(rec, article) {
    if (!rec || !article || (rec.tweetId && rec.screenName)) return rec;
    try {
      for (const a of article.querySelectorAll('a[href*="/status/"]')) {
        const m = (a.getAttribute('href') || '').match(/^\/([A-Za-z0-9_]+)\/status\/(\d+)/);
        if (m) {
          if (!rec.screenName) rec.screenName = m[1];
          if (!rec.tweetId) rec.tweetId = m[2];
          break;
        }
      }
    } catch (e) { /* ignore */ }
    return rec;
  }

  function resolveRecord(video, article) {
    const poster = video.poster || video.getAttribute('poster') || '';
    const mid = extractMediaId(poster);
    if (mid && mediaStore.has(mid)) return enrichFromArticle(mediaStore.get(mid), article);

    // 备用：通过推文链接找
    const ids = [];
    if (article) {
      for (const a of article.querySelectorAll('a[href*="/status/"]')) {
        const m = (a.getAttribute('href') || '').match(/\/status\/(\d+)/);
        if (m && ids.indexOf(m[1]) === -1) ids.push(m[1]);
      }
    }
    for (const id of ids) {
      const list = tweetMedia.get(id);
      if (!list || !list.length) continue;
      if (list.length === 1) return enrichFromArticle(list[0], article);
      // 同一推文多个视频：按页面中视频顺序匹配
      const vids = article ? [...article.querySelectorAll('video')] : [];
      const k = vids.indexOf(video);
      if (k >= 0 && list[k]) return enrichFromArticle(list[k], article);
    }
    return null;
  }

  /* ============================ 界面注入 ============================ */

  const ICON_DL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5v11.5"/><path d="M7 10.5l5 5 5-5"/><path d="M4.5 20h15"/></svg>';
  const ICON_CARET = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';

  let menuCloser = null;
  let menuEsc = null;
  let menuEl = null;
  function closeMenus() {
    if (menuEl) { menuEl.remove(); menuEl = null; }
    document.querySelectorAll('.xvdl-menu').forEach((m) => m.remove());
    if (menuCloser) {
      document.removeEventListener('click', menuCloser, true);
      document.removeEventListener('contextmenu', menuCloser, true);
      window.removeEventListener('scroll', closeMenus, true);
      window.removeEventListener('resize', closeMenus);
      menuCloser = null;
    }
    if (menuEsc) {
      document.removeEventListener('keydown', menuEsc, true);
      menuEsc = null;
    }
  }

  // 给菜单挂上「点外部 / 按 Esc / 滚动 / 缩放」关闭的监听
  function armMenuDismiss(menu, menuCloserFn) {
    menuEl = menu;
    menuCloser = menuCloserFn;
    menuEsc = (ev) => { if (ev.key === 'Escape') closeMenus(); };
    setTimeout(() => {
      if (menu.isConnected) {
        document.addEventListener('click', menuCloser, true);
        document.addEventListener('contextmenu', menuCloser, true);
        document.addEventListener('keydown', menuEsc, true);
        window.addEventListener('scroll', closeMenus, true);
        window.addEventListener('resize', closeMenus);
      }
    }, 0);
  }

  function stop(e) { e.preventDefault(); e.stopPropagation(); }

  function openMenu(wrap, video, article) {
    closeMenus();
    const rec = resolveRecord(video, article);
    if (!rec) {
      toast('未捕获到该视频的地址，请刷新页面后重试', 3500);
      return;
    }
    const menu = document.createElement('div');
    menu.className = 'xvdl-menu';

    rec.variants.forEach((v, i) => {
      const item = document.createElement('div');
      item.className = 'xvdl-item';
      const left = document.createElement('span');
      left.textContent = (i === 0 ? '最佳画质 · ' : '') + (v.width ? v.width + '×' + v.height : 'MP4');
      const right = document.createElement('span');
      right.className = 'xvdl-dim';
      right.textContent = v.bitrate ? (v.bitrate / 1e6).toFixed(2) + ' Mbps' : '';
      item.appendChild(left);
      item.appendChild(right);
      item.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeMenus();
        downloadVariant(rec, v);
      });
      menu.appendChild(item);
    });

    const copy = document.createElement('div');
    copy.className = 'xvdl-item xvdl-copy';
    copy.textContent = '复制视频直链';
    copy.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeMenus();
      try {
        await navigator.clipboard.writeText(rec.variants[0].url);
        toast('已复制最高画质直链', 2000);
      } catch (err) {
        toast('复制失败：' + ((err && err.message) || err), 3000);
      }
    });
    menu.appendChild(copy);

    // 菜单挂到 body 并用 fixed 定位，避免被播放器 overflow:hidden 裁剪
    (document.body || document.documentElement).appendChild(menu);
    const r = wrap.getBoundingClientRect();
    menu.style.right = Math.max(8, window.innerWidth - r.right) + 'px';
    if (wrap.classList.contains('xvdl-bar')) {
      menu.style.bottom = (window.innerHeight - r.top + 8) + 'px'; // 控件栏模式：向上弹出
    } else {
      menu.style.top = (r.bottom + 6) + 'px'; // 兜底模式：向下弹出
    }

    armMenuDismiss(menu, (ev) => {
      if (menu.contains(ev.target)) return;
      if (ev.target === wrap || wrap.contains(ev.target)) return;
      closeMenus();
    });
  }

  /* ============================ GIF 右键保存 ============================ */

  // X 的动图以 <video> 播放：src 直接是 video.twimg.com/tweet_video/<token>.mp4，poster 是 tweet_video_thumb/<token>
  function getGifInfo(video) {
    const src = video.currentSrc || video.src || '';
    const poster = video.poster || video.getAttribute('poster') || '';
    const sm = src.match(/video\.twimg\.com\/tweet_video\/([A-Za-z0-9_-]+)\.mp4/);
    const pm = poster.match(/tweet_video_thumb\/([A-Za-z0-9_-]+)/);
    if (!sm && !pm) return null;
    return { src: sm ? src : null, token: (pm && pm[1]) || (sm && sm[1]) || null };
  }

  function gifFromArticle(video, article) {
    let screenName = null, tweetId = null;
    if (article) {
      for (const a of article.querySelectorAll('a[href*="/status/"]')) {
        const m = (a.getAttribute('href') || '').match(/^\/([A-Za-z0-9_]+)\/status\/(\d+)/);
        if (m) { screenName = m[1]; tweetId = m[2]; break; }
      }
    }
    return { screenName, tweetId };
  }

  // 优先用捕获到的接口/首屏数据，取不到时退回 video.src 直链
  function resolveGifRecord(video, article, info) {
    const w = video.videoWidth || 0, h = video.videoHeight || 0;
    const dom = gifFromArticle(video, article);
    let rec = null;
    try { rec = resolveRecord(video, article); } catch (e) { /* ignore */ }
    if (rec && rec.variants && rec.variants.length) {
      const v0 = rec.variants[0];
      if (!v0.width && w) { v0.width = w; v0.height = h; }
      if (!rec.screenName) rec.screenName = dom.screenName;
      if (!rec.tweetId) rec.tweetId = dom.tweetId;
      return rec;
    }
    if (!info || !info.src) return null;
    return {
      mediaId: info.token || 'gif',
      tweetId: dom.tweetId,
      screenName: dom.screenName,
      type: 'animated_gif',
      durationMs: 0,
      variants: [{ url: info.src, bitrate: 0, width: w, height: h, label: (w && h) ? w + '×' + h : 'GIF' }],
    };
  }

  function buildGifFileName(rec, video, article) {
    const who = rec.screenName ? '@' + rec.screenName + '_' : '';
    const tid = rec.tweetId || rec.mediaId || 'gif';
    let idx = '';
    if (article) {
      const vids = [...article.querySelectorAll('video')];
      if (vids.length > 1) {
        const k = vids.indexOf(video);
        if (k >= 0) idx = '_' + (k + 1);
      }
    }
    return sanitizeName(`${who}${tid}${idx}_gif`) + '.mp4';
  }

  function openGifMenu(x, y, video, info) {
    closeMenus();
    const article = video.closest('article');
    const rec = resolveGifRecord(video, article, info);
    if (!rec) return;
    const menu = document.createElement('div');
    menu.className = 'xvdl-menu xvdl-ctx';

    const save = document.createElement('div');
    save.className = 'xvdl-item';
    const sLeft = document.createElement('span');
    sLeft.textContent = '保存 GIF';
    const sRight = document.createElement('span');
    sRight.className = 'xvdl-dim';
    const v0 = rec.variants[0];
    sRight.textContent = (v0.width && v0.height) ? v0.width + '×' + v0.height : '';
    save.appendChild(sLeft);
    save.appendChild(sRight);
    save.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeMenus();
      downloadVariant(rec, rec.variants[0], buildGifFileName(rec, video, article));
    });
    menu.appendChild(save);

    const copy = document.createElement('div');
    copy.className = 'xvdl-item xvdl-copy';
    copy.textContent = '复制 GIF 直链';
    copy.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeMenus();
      try {
        await navigator.clipboard.writeText(rec.variants[0].url);
        toast('已复制 GIF 直链', 2000);
      } catch (err) {
        toast('复制失败：' + ((err && err.message) || err), 3000);
      }
    });
    menu.appendChild(copy);

    (document.body || document.documentElement).appendChild(menu);
    const mr = menu.getBoundingClientRect();
    const left = Math.max(8, Math.min(x, window.innerWidth - mr.width - 8));
    const top = Math.max(8, Math.min(y, window.innerHeight - mr.height - 8));
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';

    armMenuDismiss(menu, (ev) => {
      if (menu.contains(ev.target)) return;
      closeMenus();
    });
  }

  // 全局捕获 contextmenu：比 React 根节点上的捕获监听更早，能拦住 X 自己的右键菜单；
  // 只有右键落在 GIF 的播放器遮罩区域内才接管，普通视频/页面其它区域不受影响
  function onDocContextMenu(e) {
    const t = e.target;
    if (!t || typeof t.closest !== 'function') return;
    const overlay = t.closest('[data-press-control]');
    if (!overlay) return;
    const box = overlay.parentElement;
    const video = box && box.querySelector(':scope > video');
    if (!video) return;
    const info = getGifInfo(video);
    if (!info) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    openGifMenu(e.clientX, e.clientY, video, info);
  }
  document.addEventListener('contextmenu', onDocContextMenu, true);

  // 找到按钮应该挂载的宿主节点：
  //  - bar：播放器控件栏右侧按钮组（进度条下方那行按钮，挂在其最前）
  //  - overlay：页面不是新版控件栏结构时的兜底（视频右上角）
  //  - null：控件栏结构存在但当前处于隐藏/未挂载状态（鼠标移入后会自动挂载，重试即可）
  //
  // X 的控件栏右侧按钮组有两种已知布局，都需要兼容：
  //  A) 右侧组 = [时间显示, 按钮组 div.flex(静音/设置/画中画/全屏)]  → 插在按钮组 div.flex 之前
  //  B) 右侧组 = [设置, 画中画, 展开, 全屏]（时间与静音在左侧组）      → 插在右侧组最前
  function findHost(box) {
    const overlay = box.querySelector('[data-press-control]');
    if (!overlay) return { host: box, mode: 'overlay', before: null };
    const bar = overlay.querySelector('[class*="@container/controls"]') || overlay.querySelector('.group\\/controls');
    const row = bar && bar.lastElementChild;
    // 行内必须是「左侧组 + 右侧组」两个子元素，且右侧组里确实有按钮；否则视为控件栏尚未渲染完整，等下次扫描
    if (!row || row.children.length < 2) return { host: null, mode: 'bar', before: null };
    const right = row.lastElementChild;
    if (!right || !right.querySelector('button')) return { host: null, mode: 'bar', before: null };
    const last = right.lastElementChild;
    const isCluster = last.tagName === 'DIV' && last.querySelectorAll('button').length >= 2;
    return { host: right, mode: 'bar', before: isCluster ? last : right.firstElementChild };
  }

  function attach(video) {
    const box = video.parentElement;
    if (!box) return;
    const { host, mode, before } = findHost(box);
    if (!host) {
      // 控件栏未就绪/已卸载时清掉残留的旧按钮（例如挂到了别的分组里）
      if (mode === 'bar') box.querySelectorAll('.xvdl-wrap').forEach((w) => w.remove());
      return;
    }
    if (host.querySelector(':scope > .xvdl-wrap')) return;
    // 清掉挂在其它位置的旧按钮，避免重复
    box.querySelectorAll('.xvdl-wrap').forEach((w) => { if (w.parentElement !== host) w.remove(); });
    if (mode === 'overlay' && getComputedStyle(host).position === 'static') host.style.position = 'relative';

    const wrap = document.createElement('div');
    wrap.className = 'xvdl-wrap ' + (mode === 'bar' ? 'xvdl-bar' : 'xvdl-overlay');

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'xvdl-btn';
    btn.title = '下载视频（最高画质 MP4）';
    btn.setAttribute('aria-label', '下载视频');
    btn.innerHTML = ICON_DL + '<span class="xvdl-label">下载</span>';

    const caret = document.createElement('button');
    caret.type = 'button';
    caret.className = 'xvdl-caret';
    caret.title = '选择清晰度';
    caret.setAttribute('aria-label', '选择清晰度');
    caret.innerHTML = ICON_CARET;

    for (const el of [btn, caret]) {
      for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'touchstart', 'click']) {
        el.addEventListener(t, (e) => e.stopPropagation());
      }
    }

    btn.addEventListener('click', (e) => {
      stop(e);
      closeMenus();
      const article = video.closest('article');
      const rec = resolveRecord(video, article);
      if (!rec) {
        toast('未捕获到该视频的地址，请刷新页面后重试', 3500);
        return;
      }
      downloadVariant(rec, rec.variants[0]);
    });

    caret.addEventListener('click', (e) => {
      stop(e);
      const article = video.closest('article');
      if (menuEl && menuEl.isConnected) { closeMenus(); return; }
      openMenu(wrap, video, article);
    });

    wrap.appendChild(btn);
    wrap.appendChild(caret);
    if (mode === 'bar') host.insertBefore(wrap, before || host.firstElementChild);
    else host.appendChild(wrap);
  }

  function scan() {
    try { ingestTsr(); } catch (e) { /* ignore */ }
    if (!document.body) return;
    let videos;
    try { videos = document.querySelectorAll('article video'); } catch (e) { return; }
    for (const v of videos) {
      try { attach(v); } catch (e) { /* ignore */ }
    }
  }

  let scanTimer = 0;
  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = 0;
      scan();
    }, 60);
  }

  function start() {
    injectStyle();
    scan();
    const mo = new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.addedNodes && m.addedNodes.length) { scheduleScan(); return; }
      }
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });
    // SPA 路由切换后也重新扫描
    window.addEventListener('popstate', scheduleScan);
    setInterval(scheduleScan, 2500);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
