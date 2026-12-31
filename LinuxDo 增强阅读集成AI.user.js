// ==UserScript==
// @name         LinuxDo 增强阅读 + AI总结
// @namespace    https://linux.do/
// @version      1.6.60
// @license      MIT
// @description  在 LINUX DO 列表页点击标题即可弹窗预览整帖，楼中楼展示、点赞、回复、收藏、原图灯箱一应俱全，并按真实阅读节奏上报已读进度——无需离开列表页，也无需反复返回。集成 AI 网页内容总结，一键总结主贴及评论区讨论。
// @author       Fashion
// @match        https://linux.do/*
// @icon         https://cdn3.ldstatic.com/optimized/4X/6/a/6/6a6affc7b1ce8140279e959d32671304db06d5ab_2_180x180.png
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM.xmlHttpRequest
// @connect      *
// @require      https://cdnjs.cloudflare.com/ajax/libs/markdown-it/13.0.1/markdown-it.min.js
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  const BASE = location.origin;
  const PAGE_SIZE = 20;          // 每次请求帖子数（与 Discourse 默认一致），也是 loadUp/loadDown 每次追加的数量
  const READ_THRESHOLD = 1500;
  const FLUSH_INTERVAL = 5000;
  let ME_USERNAME = null;
  let mePromiseInFlight = null;

  // --- 嵌套树 API 状态管理 ---
  const idToPost = new Map();     // postId → post 数据（混合索引）
  let nestedTreeRoots = [];       // 顶层回复数组
  let nestedHasMoreRoots = false; // 是否有更多顶层回复
  let nestedRootsPage = 0;        // 当前已加载的分页号

  const MENU_PANEL_SEL = '.menu-panel, .user-menu, .quick-access-panel, .notifications';
  const SEARCH_SEL = '.search-results, .fps-result, .search-menu, .search-menu-container, .search-result-topic';

  /* ============ 1. 样式 ============ */
  const style = document.createElement('style');
  style.textContent = `
    .ldp-overlay{position:fixed;inset:0;z-index:2147483000;display:flex;
      align-items:center;justify-content:center;background:rgba(15,23,42,.42);
      -webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px);
      opacity:0;transition:opacity .16s ease-out;}
    .ldp-overlay.is-open{opacity:1;}
    .ldp-overlay.is-closing{opacity:0;pointer-events:none;transition:opacity .13s ease-in;}
    .ldp-modal{position:relative;display:flex;flex-direction:column;
      width:90%;max-width:1000px;height:90vh;
      border-radius:16px;overflow:hidden;
      border:1px solid color-mix(in srgb,var(--primary) 8%,transparent);
      font-size:var(--ldp-font-size,16px);
      line-height:1.65;background:var(--secondary,#fff);color:var(--primary,#222);
      box-shadow:0 20px 60px rgba(15,23,42,.18),0 4px 16px rgba(15,23,42,.06);
      opacity:0;transform:translateY(10px) scale(.985);
      transition:opacity .18s cubic-bezier(.16,1,.3,1),transform .18s cubic-bezier(.16,1,.3,1);
      will-change:transform,opacity;}
    .ldp-overlay.is-open .ldp-modal{opacity:1;transform:translateY(0) scale(1);}
    .ldp-overlay.is-closing .ldp-modal{opacity:0;transform:translateY(6px) scale(.985);
      transition:opacity .13s ease-in,transform .13s ease-in;}
    @media (prefers-reduced-motion:reduce){.ldp-overlay,.ldp-modal{transition:none!important;transform:none!important;}
      .ldp-ai-qa-bar,.ldp-ai-qa-bar-inner{transition:none!important;transform:none!important;}
      .ldp-aurora::before,.ldp-aurora::after,.ldp-sk::after{animation:none!important;}
      .ldp-aurora.hide,.ldp-loadmask.hide{transition:none!important;}}
    /* 顶部流动极光微光带（加载态） */
    .ldp-aurora{position:absolute;top:0;left:0;right:0;height:48px;z-index:12;
      pointer-events:none;opacity:1;transition:opacity .22s ease-out;}
    .ldp-aurora.hide{opacity:0;}
    .ldp-aurora::before{content:"";position:absolute;top:0;left:0;right:0;height:2.5px;
      background:linear-gradient(90deg,#38bdf8,#3b82f6,#6366f1,#a855f7,#38bdf8);
      background-size:200% 100%;animation:ldp-aurora-flow 1.8s linear infinite;}
    .ldp-aurora::after{content:"";position:absolute;top:0;left:0;right:0;height:44px;
      background:linear-gradient(90deg,#38bdf8,#3b82f6,#6366f1,#a855f7,#38bdf8);
      background-size:200% 100%;filter:blur(16px);opacity:.22;
      -webkit-mask-image:linear-gradient(to bottom,#000 0%,transparent 100%);
      mask-image:linear-gradient(to bottom,#000 0%,transparent 100%);
      animation:ldp-aurora-flow 1.8s linear infinite;}
    @keyframes ldp-aurora-flow{0%{background-position:0% 50%;}100%{background-position:200% 50%;}}
    .ldp-header{display:flex;align-items:center;gap:10px;padding:18px 28px 14px;
      border-bottom:1px solid color-mix(in srgb,var(--primary) 8%,transparent);}
    .ldp-title{margin:0;font-size:18px;font-weight:700;line-height:1.4;
      letter-spacing:-.01em;}
    .ldp-meta{font-size:12.5px;opacity:.6;margin-top:4px;}
    .ldp-head-btns{display:flex;align-items:center;gap:4px;}
    /* 上一篇 / 下一篇 导航按钮组（极简无框纯图标 + 竖线分隔） */
    .ldp-nav-group{display:inline-flex;align-items:center;gap:2px;}
    .ldp-head-sep{width:1px;height:16px;margin:0 6px;flex:none;
      background:color-mix(in srgb,var(--primary) 12%,transparent);}
    .ldp-nav-btn,.ldp-close{width:30px;height:30px;flex:none;display:inline-flex;
      align-items:center;justify-content:center;cursor:pointer;
      border:none;border-radius:7px;background:transparent;padding:0;line-height:1;
      color:var(--primary-medium,#52525b);
      transition:background .15s ease,color .15s ease,transform .1s ease;}
    .ldp-nav-btn svg,.ldp-close svg{width:16px;height:16px;display:block;flex:none;
      fill:none;stroke:currentColor;stroke-width:1.65;
      stroke-linecap:round;stroke-linejoin:round;}
    .ldp-nav-btn:hover,.ldp-close:hover{
      background:color-mix(in srgb,var(--primary) 6%,transparent);
      color:var(--primary,#111827);}
    .ldp-nav-btn:active,.ldp-close:active{transform:scale(.94);}
    .ldp-nav-btn:disabled{opacity:.28;cursor:default;pointer-events:none;}
    .ldp-body{flex:1;min-height:0;position:relative;
      padding:18px 36px 28px;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;
      scrollbar-width:thin;}
    .ldp-body::-webkit-scrollbar{width:8px;}
    .ldp-body::-webkit-scrollbar-thumb{
      background:color-mix(in srgb,var(--primary) 16%,transparent);
      border-radius:8px;border:2px solid transparent;background-clip:padding-box;}
    .ldp-body::-webkit-scrollbar-track{background:transparent;}
    @media (max-width:720px){
      .ldp-header{padding:14px 18px 12px;}
      .ldp-body{padding:14px 18px 20px;}
      .ldp-loadmask{padding:14px 18px 20px;}
      .ldp-sk-comment.is-nested{margin-left:24px;padding-left:12px;}
    }

    /* 楼层滑动跳转条（仿 L 站原生） */
    .ldp-slider{position:absolute;top:0;right:12px;bottom:0;width:20px;z-index:8;
      display:flex;flex-direction:column;align-items:center;
      pointer-events:none;}
    .ldp-slider[hidden]{display:none;}
    .ldp-slider-track{position:absolute;top:34px;bottom:34px;left:50%;
      width:2px;transform:translateX(-50%);border-radius:2px;
      background:color-mix(in srgb,var(--primary) 14%,transparent);
      opacity:0;transition:opacity .15s;pointer-events:auto;}
    .ldp-slider-track::before{content:"";position:absolute;left:50%;top:-8px;
      bottom:-8px;width:16px;transform:translateX(-50%);}
    .ldp-slider:hover .ldp-slider-track,.ldp-slider-track:hover,
    .ldp-slider.dragging .ldp-slider-track{opacity:1;}
    .ldp-slider-thumb{position:absolute;left:50%;transform:translate(-50%,-50%);
      display:flex;flex-direction:column;align-items:center;justify-content:center;
      min-width:24px;height:64px;padding:0 2px;gap:4px;border-radius:999px;
      background:var(--secondary,#fff);color:var(--primary,#111827);
      border:1px solid color-mix(in srgb,var(--primary) 12%,transparent);
      box-shadow:0 2px 10px rgba(15,23,42,.08);cursor:grab;pointer-events:auto;
      font-size:11px;font-weight:600;line-height:1.1;
      transition:transform .1s,box-shadow .15s;white-space:nowrap;user-select:none;}
    .ldp-slider-thumb:hover{box-shadow:0 4px 14px rgba(15,23,42,.14);}
    .ldp-slider-thumb:active{cursor:grabbing;transform:translate(-50%,-50%) scale(1.06);}
    .ldp-slider-sep{width:10px;height:1px;
      background:color-mix(in srgb,var(--primary) 14%,transparent);}
    .ldp-slider-total{opacity:.5;font-size:10px;font-weight:500;}
    .ldp-slider-tip{position:absolute;right:40px;background:var(--primary,#222);
      color:var(--secondary,#fff);font-size:12px;font-weight:600;padding:3px 8px;
      border-radius:6px;white-space:nowrap;transform:translateY(-50%);opacity:0;
      transition:opacity .15s;pointer-events:none;}
    .ldp-slider-tip.show{opacity:1;}
    .ldp-slider-tip::after{content:"";position:absolute;right:-5px;top:50%;
      transform:translateY(-50%);border:4px solid transparent;
      border-left-color:var(--primary,#222);}

    /* 底部悬浮操作栏 */
    .ldp-footer{flex:none;display:flex;align-items:center;justify-content:space-around;
      gap:4px;padding:10px 24px;
      border-top:1px solid color-mix(in srgb,var(--primary) 8%,transparent);
      background:var(--secondary,#fff);}
    .ldp-fbtn{background:transparent;border:none;cursor:pointer;display:flex;
      align-items:center;gap:6px;font-size:13.5px;font-weight:500;
      color:var(--primary-medium,#4b5563);
      padding:7px 14px;border-radius:8px;transition:background .15s,color .15s;
      white-space:nowrap;text-decoration:none;}
    .ldp-fbtn:hover{background:var(--primary-very-low,#f3f4f6);color:var(--primary,#111827);}
    .ldp-fbtn svg{width:18px;height:18px;flex:none;fill:none;stroke:currentColor;
      stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round;}
    .ldp-fbtn:disabled{cursor:default;opacity:.5;pointer-events:none;}
    .ldp-fbtn.loading{opacity:.6;pointer-events:none;}
    .ldp-fbtn.liked{color:#ef4444;}
    .ldp-fbtn.liked svg{fill:#ef4444;stroke:#ef4444;}
    .ldp-fbtn.bookmarked{color:var(--tertiary,#2563eb);}
    .ldp-fbtn.bookmarked svg{fill:var(--tertiary,#2563eb);stroke:var(--tertiary,#2563eb);}

    /* AI 总结底栏按钮多状态（后台静默生成） */
    .ldp-f-aisummary{position:relative;}
    .ldp-f-aisummary.is-loading{color:var(--primary,#111827);
      background:color-mix(in srgb,var(--primary) 5%,transparent);}
    .ldp-f-aisummary.is-done{color:var(--primary,#111827);}
    .ldp-f-aisummary.is-error{color:var(--danger,#ef4444);}
    .ldp-ai-btn-spinner{width:14px;height:14px;flex:none;border-radius:50%;box-sizing:border-box;
      border:1.5px solid color-mix(in srgb,var(--primary) 24%,transparent);
      border-top-color:var(--primary,#111827);
      animation:ldp-ai-spin .75s linear infinite;}
    .ldp-ai-dot{width:6px;height:6px;border-radius:50%;flex:none;
      background:var(--success,#16a34a);}
    .ldp-f-aisummary.is-error .ldp-ai-dot{background:var(--danger,#ef4444);}

    /* 楼主帖自身的点赞/回复按钮已挪到底部操作栏，这里隐藏原位置 */
    .ldp-topic > .ldp-post > .ldp-actions{display:none;}

    /* 骨架屏 */
    .ldp-loadmask{position:absolute;inset:0;z-index:5;
      padding:18px 36px 28px;overflow:hidden;
      background:var(--secondary,#fff);color:inherit;}
    .ldp-loadmask::after{content:"";position:absolute;left:0;right:0;bottom:0;
      height:96px;pointer-events:none;
      background:linear-gradient(to bottom,transparent,var(--secondary,#fff));}
    .ldp-loadmask.hide{opacity:0;pointer-events:none;transition:opacity .22s ease-out;}
    .ldp-sk{position:relative;overflow:hidden;border-radius:6px;
      background:var(--primary-low,#e9e9e9);
      background:color-mix(in srgb,var(--primary) 8%,transparent);}
    .ldp-sk::after{content:"";position:absolute;inset:0;
      transform:translateX(-100%);
      background:linear-gradient(90deg,transparent,color-mix(in srgb,var(--secondary,#fff) 58%,transparent),transparent);
      animation:ldp-shimmer 1.45s cubic-bezier(.4,0,.2,1) infinite;}
    @keyframes ldp-shimmer{100%{transform:translateX(100%);}}
    .ldp-sk-title{height:18px;width:55%;border-radius:6px;
      display:inline-block;vertical-align:middle;}
    .ldp-sk-meta{height:11px;width:35%;border-radius:5px;
      display:inline-block;}
    .ldp-sk-head{display:flex;align-items:center;gap:10px;margin:12px 0 10px;}
    .ldp-sk-avatar{width:32px;height:32px;border-radius:50%;flex:none;}
    .ldp-sk-line{height:12px;}
    .ldp-sk-w20{width:20%;}.ldp-sk-w30{width:30%;}.ldp-sk-w40{width:40%;}.ldp-sk-w50{width:50%;}
    .ldp-sk-w60{width:60%;}.ldp-sk-w70{width:70%;}.ldp-sk-w80{width:80%;}.ldp-sk-w90{width:90%;}
    .ldp-sk-w92{width:92%;}.ldp-sk-w100{width:100%;}
    .ldp-sk-para .ldp-sk-line{margin-bottom:8px;}
    .ldp-sk-section{height:11px;width:64px;border-radius:4px;margin:0 0 16px;}
    .ldp-sk-divider{height:1px;background:var(--primary-low,#e0e0e0);margin:16px 0 12px;}
    .ldp-sk-comment{display:flex;gap:10px;margin-bottom:18px;}
    .ldp-sk-comment .ldp-sk-avatar{width:28px;height:28px;}
    .ldp-sk-comment.is-nested{margin-left:38px;padding-left:14px;
      border-left:2px solid color-mix(in srgb,var(--primary) 10%,transparent);}
    .ldp-sk-comment.is-nested .ldp-sk-avatar{width:24px;height:24px;}
    .ldp-sk-cbody{flex:1;}

    /* 方案 1：居中极简错误引导页（Cloudflare 过盾 / 权限不足 / 普通失败） */
    .ldp-err-view{min-height:100%;display:flex;flex-direction:column;
      align-items:center;justify-content:center;text-align:center;
      padding:36px 20px;box-sizing:border-box;}
    .ldp-err-icon{width:44px;height:44px;border-radius:12px;display:inline-flex;
      align-items:center;justify-content:center;margin-bottom:16px;
      background:color-mix(in srgb,var(--tertiary,#2563eb) 10%,transparent);
      color:var(--tertiary,#2563eb);}
    .ldp-err-icon.is-muted{background:color-mix(in srgb,var(--primary) 7%,transparent);
      color:var(--primary-medium,#6b7280);}
    .ldp-err-icon.is-danger{background:color-mix(in srgb,#ef4444 10%,transparent);
      color:#ef4444;}
    .ldp-err-icon svg{width:22px;height:22px;fill:none;stroke:currentColor;
      stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round;display:block;}
    .ldp-err-title{margin:0 0 8px;font-size:18px;font-weight:700;line-height:1.35;
      color:var(--primary,#111827);letter-spacing:-.01em;}
    .ldp-err-desc{margin:0 0 22px;max-width:420px;font-size:13.5px;line-height:1.6;
      color:var(--primary-medium,#6b7280);}
    .ldp-err-actions{display:flex;align-items:center;justify-content:center;
      gap:10px;flex-wrap:wrap;}
    .ldp-err-btn{height:36px;padding:0 16px;border-radius:8px;font-size:13.5px;
      font-weight:500;font-family:inherit;cursor:pointer;display:inline-flex;
      align-items:center;justify-content:center;text-decoration:none;
      box-sizing:border-box;
      transition:opacity .15s,background .15s,color .15s,border-color .15s,transform .1s;}
    .ldp-err-btn:active{transform:scale(.97);}
    .ldp-err-btn-primary{border:none;background:var(--primary,#111827);
      color:var(--secondary,#fff);padding:0 18px;}
    .ldp-err-btn-primary:hover{opacity:.88;color:var(--secondary,#fff);}
    .ldp-err-btn-secondary{border:1px solid color-mix(in srgb,var(--primary) 14%,transparent);
      background:var(--secondary,#fff);color:var(--primary,#111827);}
    .ldp-err-btn-secondary:hover{background:var(--primary-very-low,#f3f4f6);
      border-color:color-mix(in srgb,var(--primary) 22%,transparent);
      color:var(--primary,#111827);}
    .ldp-err-btn-ghost{border:none;background:transparent;
      color:var(--primary-medium,#6b7280);padding:0 12px;}
    .ldp-err-btn-ghost:hover{background:color-mix(in srgb,var(--primary) 6%,transparent);
      color:var(--primary,#111827);}
    /* 楼主帖区块 */
    .ldp-topic{padding:4px 0 18px;margin-bottom:4px;
      border-bottom:1px solid color-mix(in srgb,var(--primary) 8%,transparent);}
    .ldp-topic .ldp-post{padding:0;border-bottom:none;}

    /* 评论区分隔：弱化为浅灰小标签 */
    .ldp-comments-header{display:flex;align-items:baseline;gap:6px;
      margin:0;padding:10px 0 4px;border-top:none;
      font-size:12px;font-weight:600;letter-spacing:.02em;opacity:.55;}
    .ldp-comments-count{font-size:12px;font-weight:500;opacity:.8;}
    .ldp-comments{padding-top:4px;}
    .ldp-comments-empty{padding:18px 0;text-align:center;opacity:.5;font-size:13px;}

    .ldp-post{padding:16px 0;
      border-bottom:1px solid color-mix(in srgb,var(--primary) 7%,transparent);}
    .ldp-post.ldp-flash{animation:ldp-flash-bg 1.6s ease;}
    @keyframes ldp-flash-bg{
      0%{background:rgba(8,132,255,.16);}
      100%{background:transparent;}
    }
    .ldp-post-head{display:flex;align-items:center;gap:8px;margin-bottom:6px;}
    .ldp-avatar-link{display:inline-flex;align-items:center;justify-content:center;
      flex:none;border-radius:50%;text-decoration:none;cursor:pointer;
      transition:transform .15s ease,box-shadow .15s ease,opacity .15s ease;}
    .ldp-avatar-link:hover{transform:scale(1.05);
      box-shadow:0 0 0 2px color-mix(in srgb,var(--tertiary,#2563eb) 35%,transparent);}
    .ldp-avatar-link:focus-visible{outline:2px solid var(--tertiary,#2563eb);outline-offset:2px;}
    .ldp-avatar{width:28px;height:28px;border-radius:50%;object-fit:cover;flex:none;display:block;}
    .ldp-author{font-weight:600;}
    .ldp-op{font-size:11px;font-weight:600;letter-spacing:.3px;
      color:var(--tertiary,#2563eb);
      background:color-mix(in srgb,var(--tertiary,#2563eb) 10%,transparent);
      border:1px solid color-mix(in srgb,var(--tertiary,#2563eb) 28%,transparent);
      border-radius:5px;padding:1px 6px;}
    .ldp-me{font-size:11px;font-weight:600;letter-spacing:.3px;
      color:var(--success,#16a34a);
      background:color-mix(in srgb,var(--success,#16a34a) 10%,transparent);
      border:1px solid color-mix(in srgb,var(--success,#16a34a) 28%,transparent);
      border-radius:5px;padding:1px 6px;}
    .ldp-user{font-size:12px;opacity:.6;}
    .ldp-time{font-size:12px;opacity:.55;}
    .ldp-floor{font-size:12px;opacity:.5;margin-left:auto;
      padding-left:8px;white-space:nowrap;}
    .ldp-content{overflow-wrap:anywhere;word-break:break-word;}
    .ldp-content table{display:block;max-width:100%;overflow-x:auto;border-collapse:collapse;}
    .ldp-content img{max-width:100%;height:auto;cursor:zoom-in;border-radius:4px;}
    .ldp-content .video-placeholder-container{max-width:100%;overflow:hidden;border-radius:6px;}
    .ldp-content .video-placeholder-container[data-video-src]:not(.ldp-video-ready){
      position:relative;background:#000;cursor:pointer;}
    .ldp-content .video-placeholder-container[data-video-src]:not(.ldp-video-ready)::before{
      content:"";position:absolute;z-index:3;left:50%;top:50%;width:62px;height:62px;
      transform:translate(-50%,-50%);border:2px solid rgba(255,255,255,.92);
      border-radius:50%;background:rgba(0,0,0,.58);pointer-events:none;
      box-shadow:0 4px 18px rgba(0,0,0,.35);transition:background .18s,transform .18s;}
    .ldp-content .video-placeholder-container[data-video-src]:not(.ldp-video-ready)::after{
      content:"";position:absolute;z-index:4;left:50%;top:50%;
      transform:translate(-35%,-50%);border-top:11px solid transparent;
      border-bottom:11px solid transparent;border-left:18px solid #fff;
      pointer-events:none;filter:drop-shadow(0 1px 2px rgba(0,0,0,.45));}
    .ldp-content .video-placeholder-container[data-video-src]:not(.ldp-video-ready):hover::before{
      background:rgba(8,132,255,.82);transform:translate(-50%,-50%) scale(1.06);}
    .ldp-content .video-placeholder-container[data-video-src]:not(.ldp-video-ready)
      .video-placeholder-overlay{display:none;}
    .ldp-content .video-placeholder-container.ldp-video-ready{cursor:default!important;background:#000;}
    .ldp-content video{display:block;width:100%;max-width:100%;max-height:70vh;background:#000;}
    .ldp-content pre{overflow:auto;background:var(--primary-very-low,#f6f6f6);
      padding:10px;border-radius:6px;}
    .ldp-children{margin:10px 0 0 14px;padding-left:16px;
      border-left:1.5px solid color-mix(in srgb,var(--primary) 12%,transparent);}
    .ldp-children > .ldp-post{padding:12px 16px;margin-bottom:8px;border-bottom:none;
      border-radius:10px;
      background:color-mix(in srgb,var(--primary) 2.5%,var(--secondary,#fff));}
    .ldp-actions{display:flex;gap:10px;margin-top:8px;font-size:12px;align-items:center;}
    .ldp-btn{cursor:pointer;border:none;background:transparent;color:inherit;
      opacity:.7;display:inline-flex;align-items:center;gap:4px;
      padding:3px 7px;border-radius:6px;transition:background .15s,opacity .15s;}
    .ldp-btn:hover{opacity:1;background:var(--primary-very-low,#f3f4f6);}
    .ldp-btn svg{flex:none;fill:none;stroke:currentColor;stroke-width:1.75;
      stroke-linecap:round;stroke-linejoin:round;}
    .ldp-btn:disabled{cursor:default;opacity:.4;}
    .ldp-like.liked{color:#ef4444;opacity:1;font-weight:600;}
    .ldp-like.liked svg{fill:#ef4444;stroke:#ef4444;}

    .ldp-replybox{margin-top:8px;display:none;position:relative;}
    .ldp-replybox.open{display:block;}
    .ldp-replybox textarea{width:100%;min-height:90px;box-sizing:border-box;
      border:1px solid color-mix(in srgb,var(--primary) 14%,transparent);
      border-radius:8px;padding:9px 11px;
      font:inherit;background:var(--secondary,#fff);color:inherit;resize:vertical;}
    .ldp-replybox textarea.uploading{opacity:0.6;pointer-events:none;}
    .ldp-send{margin-top:6px;background:var(--tertiary,#08c);color:#fff;border:none;
      border-radius:6px;padding:6px 14px;cursor:pointer;}
    .ldp-reply-tip{margin-left:10px;font-size:12px;color:#3ea66b;opacity:0;
      transition:opacity .25s ease;}
    .ldp-reply-tip.show{opacity:1;}

    .ldp-loading-tip{padding:14px 0;text-align:center;font-size:13px;
      color:var(--primary-medium,#888);display:none;user-select:none;}
    .ldp-loading-tip.show{display:block;}
    .ldp-loading-tip .ldp-tip-icon{display:inline-block;margin-right:6px;
      animation:ldp-spin .9s linear infinite;}
    @keyframes ldp-spin{from{transform:rotate(0deg);}to{transform:rotate(360deg);}}

    /* 上方/下方懒加载触发提示 */
    .ldp-load-up-tip,.ldp-load-down-tip{
      padding:10px 0;text-align:center;font-size:12px;
      color:var(--primary-medium,#999);user-select:none;display:none;}
    .ldp-load-up-tip.show,.ldp-load-down-tip.show{display:block;}
    .ldp-load-up-tip .ldp-tip-icon,.ldp-load-down-tip .ldp-tip-icon{
      display:inline-block;margin-right:4px;animation:ldp-spin .9s linear infinite;}

    .ldp-bottom-tip{padding:16px 0;text-align:center;font-size:13px;
      color:var(--primary-medium,#888);user-select:none;}
    .ldp-top-tip{padding:10px 0;text-align:center;font-size:13px;
      color:var(--primary-medium,#888);user-select:none;}

    /* 灯箱 */
    .ldp-lightbox{position:fixed;inset:0;z-index:2147483600;display:flex;
      flex-direction:column;background:rgba(0,0,0,.9);}
    .ldp-lb-stage{flex:1;overflow:auto;display:flex;align-items:center;
      justify-content:center;padding:20px;}
    .ldp-lb-stage img{display:block;max-width:94vw;max-height:88vh;
      width:auto;height:auto;border-radius:4px;cursor:zoom-out;
      box-shadow:0 10px 40px rgba(0,0,0,.6);}
    .ldp-lb-x{position:fixed;top:14px;right:18px;z-index:1;cursor:pointer;border:none;
      background:transparent;color:#fff;font-size:30px;line-height:1;}

    /* 楼中楼"展示更多回复"按钮 */
    .ldp-sub-actions{margin-left:30px;padding-left:0;margin-top:2px;display:none;}
    .ldp-load-more-replies{font-size:12px;color:var(--tertiary,#08c);font-weight:600;
      opacity:.9;padding:4px 0;}
    .ldp-load-more-replies:hover{opacity:1;text-decoration:underline;}
    .ldp-sub-loading{font-size:12px;opacity:.5;margin-left:30px;padding-left:0;
      margin-top:2px;display:none;}

    /* ============ Boost 样式 ============ */
    .ldp-boosts-list{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:12px;min-height:0;}
    .ldp-boosts-list:empty{display:none;}
    .ldp-boost-bubble{display:inline-flex;align-items:center;gap:5px;
      padding:3px 9px 3px 4px;border-radius:999px;
      background:var(--secondary,#fff);
      border:1px solid color-mix(in srgb,var(--primary) 10%,transparent);
      box-shadow:0 1px 2px rgba(0,0,0,.02);
      font-size:12.5px;line-height:1.35;cursor:default;position:relative;
      transition:background .15s,border-color .15s;}
    .ldp-boost-bubble:hover{background:var(--primary-very-low,#f8fafc);
      border-color:color-mix(in srgb,var(--primary) 18%,transparent);}
    .ldp-b-avatar-link{display:inline-flex;align-items:center;justify-content:center;
      flex:none;border-radius:50%;text-decoration:none;cursor:pointer;
      transition:transform .15s ease,box-shadow .15s ease;}
    .ldp-b-avatar-link:hover{transform:scale(1.08);
      box-shadow:0 0 0 1.5px color-mix(in srgb,var(--tertiary,#2563eb) 40%,transparent);}
    .ldp-b-avatar-link:focus-visible{outline:2px solid var(--tertiary,#2563eb);outline-offset:1px;}
    .ldp-b-avatar{width:16px;height:16px;border-radius:50%;flex:none;display:block;}
    .ldp-boost-bubble p{margin:0;display:inline-flex;gap:2px;align-items:center;flex-wrap:wrap;}
    .ldp-boost-bubble p img.emoji{width:14px;height:14px;margin:0;vertical-align:middle;}
    .ldp-boost-del{cursor:pointer;margin-left:2px;opacity:0;font-size:13px;
      color:var(--danger,#cc4b4b);line-height:1;border:none;background:transparent;
      padding:0 2px;transition:opacity .15s;flex:none;}
    .ldp-boost-bubble:hover .ldp-boost-del{opacity:.65;}
    .ldp-boost-del:hover{opacity:1!important;}
    .ldp-boost-input-wrap{display:none;align-items:center;gap:5px;margin-top:6px;
      padding:4px 6px;border-radius:8px;
      border:1px solid var(--primary-low,#ddd);
      background:var(--secondary,#fff);}
    .ldp-boost-input-wrap.open{display:flex;}
    .ldp-boost-input{flex:1;border:none;background:transparent;outline:none;
      font-size:13px;padding:2px 4px;color:inherit;min-width:0;}
    .ldp-boost-input::placeholder{color:var(--primary-medium,#999);font-size:12px;}
    .ldp-boost-submit{width:22px;height:22px;padding:0;display:flex;flex:none;
      align-items:center;justify-content:center;border-radius:50%;
      border:1px solid #3ea66b;background:transparent;color:#3ea66b;
      cursor:pointer;font-size:14px;line-height:1;transition:all .15s;}
    .ldp-boost-submit:hover{background:#3ea66b;color:#fff;}
    .ldp-boost-submit:disabled{opacity:.5;cursor:default;pointer-events:none;}
    .ldp-boost-cancel{width:22px;height:22px;padding:0;display:flex;flex:none;
      align-items:center;justify-content:center;border-radius:50%;
      border:1px solid var(--danger,#cc4b4b);background:transparent;
      color:var(--danger,#cc4b4b);cursor:pointer;font-size:16px;line-height:1;
      transition:all .15s;}
    .ldp-boost-cancel:hover{background:var(--danger,#cc4b4b);color:#fff;}
    .ldp-btn.ldp-boost-btn{font-size:12px;}
    .ldp-btn.ldp-boost-btn:disabled{opacity:.35;cursor:default;pointer-events:none;}

    /* ============ AI 总结面板 ============ */
    .ldp-ai-overlay{position:absolute;inset:0;z-index:20;display:flex;
      flex-direction:column;background:var(--secondary,#fff);
      border-radius:16px;overflow:hidden;}
    .ldp-ai-overlay[hidden]{display:none;}
    .ldp-ai-header{display:flex;align-items:center;gap:10px;
      padding:14px 24px;
      border-bottom:1px solid color-mix(in srgb,var(--primary) 8%,transparent);
      background:var(--secondary,#fff);flex-shrink:0;}
    .ldp-ai-title{font-size:16px;font-weight:700;flex:1;display:flex;
      align-items:center;gap:8px;}
    .ldp-ai-title .ldp-ai-token{font-size:11px;font-weight:400;
      opacity:.6;}
    .ldp-ai-head-btns{display:flex;gap:6px;align-items:center;}
    .ldp-ai-head-btns button{cursor:pointer;
      border:1px solid color-mix(in srgb,var(--primary) 12%,transparent);
      background:var(--secondary,#fff);color:var(--primary-medium,#666);
      border-radius:7px;padding:4px 10px;font-size:12px;
      transition:background .15s,color .15s,border-color .15s;
      display:inline-flex;align-items:center;gap:4px;line-height:1.4;}
    .ldp-ai-head-btns button:hover{background:var(--primary-very-low,#f3f4f6);
      color:var(--primary,#111827);
      border-color:color-mix(in srgb,var(--primary) 18%,transparent);}
    .ldp-ai-head-btns .ldp-ai-close{width:30px;height:30px;padding:0;font-size:19px;
      border-radius:50%;justify-content:center;line-height:1;
      border:1px solid color-mix(in srgb,var(--primary) 12%,transparent);}
    .ldp-ai-head-btns .ldp-ai-close:hover{color:var(--primary,#111827);
      background:var(--primary-very-low,#f3f4f6);}
    .ldp-ai-content{flex:1;overflow-y:auto;padding:20px 28px;
      line-height:1.8;color:var(--primary,#222);
      font-size:calc(var(--ldp-font-size,16px) - 1px);
      -webkit-overflow-scrolling:touch;min-height:60px;scrollbar-width:thin;}
    .ldp-ai-content h1{font-size:1.6em;margin:.8em 0 .6em;
      padding-bottom:.3em;border-bottom:1px solid var(--primary-low,#f0f0f0);
      font-weight:600;}
    .ldp-ai-content h2{font-size:1.35em;margin:.8em 0 .5em;font-weight:600;}
    .ldp-ai-content h3{font-size:1.15em;margin:.7em 0 .4em;font-weight:600;}
    .ldp-ai-content p{margin:.6em 0;}
    .ldp-ai-content ul,.ldp-ai-content ol{margin:.6em 0;padding-left:1.5em;}
    .ldp-ai-content li{margin:.25em 0;}
    .ldp-ai-content blockquote{margin:.6em 0;padding:10px 14px;
      border-left:3px solid var(--tertiary,#1677ff);
      background:color-mix(in srgb,var(--tertiary,#1677ff) 7%,transparent);
      border-radius:0 6px 6px 0;}
    .ldp-ai-content code{background:var(--primary-very-low,#f5f5f5);
      padding:2px 6px;border-radius:4px;font-family:"SF Mono",Monaco,Menlo,Consolas,monospace;
      font-size:.9em;color:#ff4d4f;}
    .ldp-ai-content pre{background:var(--primary-very-low,#f6f8fa);
      padding:14px;border-radius:8px;overflow-x:auto;margin:.6em 0;}
    .ldp-ai-content pre code{background:none;color:inherit;padding:0;font-size:inherit;}
    .ldp-ai-content table{display:block;overflow-x:auto;max-width:100%;border-collapse:collapse;margin:.6em 0;}
    .ldp-ai-content th,.ldp-ai-content td{border:1px solid var(--primary-low,#f0f0f0);
      padding:8px 10px;text-align:left;}
    .ldp-ai-content th{background:var(--primary-very-low,#fafafa);font-weight:600;}
    /* ---- 本帖上下文 AI 追问（Follow-up Q&A） ---- */
    .ldp-ai-qa-list{margin-top:22px;padding-top:18px;
      border-top:1px solid color-mix(in srgb,var(--primary) 8%,transparent);
      display:flex;flex-direction:column;gap:14px;}
    .ldp-ai-qa-list[hidden]{display:none;}
    .ldp-ai-qa-item{display:flex;flex-direction:column;gap:8px;}
    .ldp-ai-qa-item-q{align-self:flex-end;max-width:86%;
      padding:8px 13px;border-radius:12px 12px 4px 12px;
      background:var(--primary-very-low,#f3f4f6);
      border:1px solid color-mix(in srgb,var(--primary) 10%,transparent);
      font-size:calc(var(--ldp-font-size,16px) - 2px);line-height:1.6;
      color:var(--primary,#222);white-space:pre-wrap;word-break:break-word;}
    .ldp-ai-qa-item-a{align-self:stretch;padding:2px 0 2px 13px;
      border-left:2px solid color-mix(in srgb,var(--primary) 12%,transparent);
      font-size:inherit;line-height:inherit;color:inherit;
      word-break:break-word;overflow-wrap:anywhere;}
    .ldp-ai-qa-answer-body{display:block;}
    .ldp-ai-qa-thinking{display:inline-flex;align-items:center;gap:7px;
      font-size:12.5px;color:var(--primary-medium,#8c8c8c);}
    .ldp-ai-qa-thinking .ldp-ai-spinner{width:13px;height:13px;border-width:2px;}
    .ldp-ai-qa-bar{flex:none;display:grid;grid-template-rows:0fr;
      background:var(--secondary,#fff);border-top:1px solid transparent;
      opacity:0;visibility:hidden;pointer-events:none;
      transition:grid-template-rows .16s ease-in,opacity .14s ease-in,border-color .16s ease-in,visibility 0s linear .16s;}
    .ldp-ai-qa-bar.is-open{grid-template-rows:1fr;
      border-top-color:color-mix(in srgb,var(--primary) 8%,transparent);
      opacity:1;visibility:visible;pointer-events:auto;
      transition:grid-template-rows .2s cubic-bezier(.16,1,.3,1),opacity .18s cubic-bezier(.16,1,.3,1),border-color .18s ease-out,visibility 0s linear 0s;}
    .ldp-ai-qa-bar-clip{overflow:hidden;min-height:0;}
    .ldp-ai-qa-bar-inner{display:flex;align-items:center;gap:8px;padding:10px 24px;
      transform:translateY(6px);transition:transform .16s ease-in;}
    .ldp-ai-qa-bar.is-open .ldp-ai-qa-bar-inner{transform:translateY(0);
      transition:transform .2s cubic-bezier(.16,1,.3,1);}
    .ldp-ai-qa-input{flex:1;min-width:0;margin:0 !important;min-height:0;
      height:32px;box-sizing:border-box;padding:0 12px;line-height:30px;
      appearance:none;-webkit-appearance:none;border-radius:8px;font-family:inherit;
      font-size:13px;
      border:1px solid color-mix(in srgb,var(--primary) 12%,transparent);
      background:var(--secondary,#fff);color:var(--primary,#222);outline:none;
      transition:border-color .15s,box-shadow .15s;}
    .ldp-ai-qa-input::placeholder{color:var(--primary-medium,#a3a3a3);}
    .ldp-ai-qa-input:focus{border-color:var(--tertiary,#1677ff);
      box-shadow:0 0 0 2px rgba(22,119,255,.1);}
    .ldp-ai-qa-input:disabled{opacity:.6;cursor:default;}
    .ldp-ai-qa-send{flex:none;display:inline-flex;align-items:center;justify-content:center;
      margin:0 !important;min-height:0;height:32px;box-sizing:border-box;
      padding:0 14px;line-height:1;border-radius:8px;cursor:pointer;
      font-family:inherit;font-size:12.5px;
      border:1px solid var(--tertiary,#1677ff);
      background:var(--tertiary,#1677ff);color:#fff;
      transition:opacity .15s,background .15s;}
    .ldp-ai-qa-send:hover{background:#4096ff;border-color:#4096ff;}
    .ldp-ai-qa-send:disabled{opacity:.45;cursor:default;pointer-events:none;}
    @media (max-width:720px){
      .ldp-ai-qa-bar-inner{padding:9px 14px;gap:6px;}
      .ldp-ai-qa-input{height:30px;margin:0 !important;font-size:12.5px;line-height:28px;}
      .ldp-ai-qa-send{height:30px;margin:0 !important;padding:0 11px;font-size:12px;}
      .ldp-ai-qa-item-q{max-width:92%;}
    }
    .ldp-ai-footer{padding:10px 24px;
      border-top:1px solid color-mix(in srgb,var(--primary) 8%,transparent);
      display:flex;justify-content:flex-end;gap:8px;align-items:center;
      flex-shrink:0;background:var(--secondary,#fff);flex-wrap:wrap;}
    .ldp-ai-prompt-label{display:inline-flex;align-items:center;height:30px;margin:0;
      padding:0;font-size:12px;line-height:1;color:var(--primary-medium,#8c8c8c);
      white-space:nowrap;}
    .ldp-ai-footer button{margin:0;padding:0 12px;height:30px;min-height:0;
      box-sizing:border-box;background:var(--secondary,#fff);
      color:var(--primary-medium,#595959);
      border:1px solid color-mix(in srgb,var(--primary) 12%,transparent);
      border-radius:7px;cursor:pointer;display:inline-flex;align-items:center;
      justify-content:center;gap:5px;font-size:12px;line-height:1;font-family:inherit;
      transition:background .15s,color .15s,border-color .15s;}
    .ldp-ai-footer button svg{display:block;flex:none;}
    .ldp-ai-footer button:hover{color:var(--primary,#111827);
      background:var(--primary-very-low,#f3f4f6);
      border-color:color-mix(in srgb,var(--primary) 18%,transparent);}
    .ldp-ai-qa-toggle[hidden]{display:none;}
    .ldp-ai-qa-toggle.is-active{color:var(--tertiary,#1677ff);border-color:color-mix(in srgb,var(--tertiary,#1677ff) 40%,transparent);background:color-mix(in srgb,var(--tertiary,#1677ff) 8%,transparent);}
    .ldp-ai-footer button.ldp-ai-qa-toggle.is-active:hover{color:var(--tertiary,#1677ff);border-color:color-mix(in srgb,var(--tertiary,#1677ff) 48%,transparent);background:color-mix(in srgb,var(--tertiary,#1677ff) 12%,transparent);}
    .ldp-ai-qa-toggle:active{transform:scale(.97);}
    .ldp-ai-footer select{margin:0;padding:0 26px 0 10px;height:30px;min-height:0;
      box-sizing:border-box;
      border:1px solid color-mix(in srgb,var(--primary) 12%,transparent);
      border-radius:7px;font-size:12px;line-height:1;font-family:inherit;
      background-color:var(--secondary,#fff);color:var(--primary-medium,#595959);
      outline:none;max-width:156px;cursor:pointer;vertical-align:middle;
      appearance:none;-webkit-appearance:none;
      background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%238c8c8c' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E");
      background-repeat:no-repeat;background-position:right 8px center;background-size:12px 12px;
      transition:border-color .15s,color .15s,background-color .15s;}
    .ldp-ai-footer select:hover{color:var(--primary,#111827);
      background-color:var(--primary-very-low,#f3f4f6);
      border-color:color-mix(in srgb,var(--primary) 24%,transparent);}
    .ldp-ai-loading{text-align:center;padding:28px 20px;color:var(--primary-medium,#8c8c8c);
      display:flex;flex-direction:column;align-items:center;gap:10px;}
    .ldp-ai-spinner{width:22px;height:22px;border:2px solid var(--primary-low,#f0f0f0);
      border-top-color:var(--tertiary,#1677ff);border-radius:50%;
      animation:ldp-ai-spin .8s linear infinite;}
    @keyframes ldp-ai-spin{to{transform:rotate(360deg);}}
    .ldp-ai-error{color:#ef4444;padding:14px;
      background:color-mix(in srgb,#ef4444 8%,var(--secondary,#fff));
      border:1px solid color-mix(in srgb,#ef4444 30%,transparent);
      border-radius:8px;font-size:13px;}

    /* 后台总结完成/失败的轻提示胶囊（底栏右上方） */
    .ldp-ai-toast{position:absolute;right:24px;bottom:64px;z-index:15;
      display:inline-flex;align-items:center;gap:8px;
      padding:7px 14px;border-radius:999px;cursor:pointer;font-family:inherit;
      background:var(--secondary,#fff);color:var(--primary,#111827);
      border:1px solid color-mix(in srgb,var(--primary) 12%,transparent);
      box-shadow:0 6px 20px rgba(15,23,42,.10),0 1px 3px rgba(15,23,42,.05);
      font-size:12.5px;font-weight:500;line-height:1.2;
      opacity:0;transform:translateY(8px);pointer-events:none;
      transition:opacity .2s ease,transform .2s ease,background .15s ease,border-color .15s ease;}
    .ldp-ai-toast[hidden]{display:none;}
    .ldp-ai-toast.show{opacity:1;transform:translateY(0);pointer-events:auto;}
    .ldp-ai-toast:hover{background:var(--primary-very-low,#f8fafc);
      border-color:color-mix(in srgb,var(--primary) 22%,transparent);}
    .ldp-ai-toast-dot{width:6px;height:6px;border-radius:50%;flex:none;
      background:var(--success,#16a34a);}
    .ldp-ai-toast.is-error .ldp-ai-toast-dot{background:var(--danger,#ef4444);}
    .ldp-ai-toast-arrow{opacity:.5;font-size:12px;}
    @media (max-width:720px){
      .ldp-ai-toast{right:14px;bottom:62px;font-size:12px;padding:6px 12px;}
    }
    .ldp-ai-loading-sub{font-size:12px;opacity:.6;margin-top:2px;text-align:center;}

    /* AI 设置弹窗 */
    .ldp-ai-set-overlay{position:fixed;inset:0;z-index:2147483500;
      background:rgba(0,0,0,.45);display:flex;align-items:center;
      justify-content:center;}
    .ldp-ai-set-panel{background:var(--secondary,#fff);border-radius:8px;
      padding:24px;width:90%;max-width:520px;max-height:85vh;overflow-y:auto;
      box-shadow:0 6px 16px rgba(0,0,0,.12);font-size:14px;}
    .ldp-ai-set-panel h3{margin:0 0 16px;padding-bottom:10px;
      border-bottom:1px solid var(--primary-low,#f0f0f0);font-size:16px;font-weight:600;}
    .ldp-ai-set-group{margin-bottom:14px;}
    .ldp-ai-set-group label{display:block;margin-bottom:6px;font-weight:500;
      font-size:14px;color:var(--primary,#434343);}
    .ldp-ai-set-group input,.ldp-ai-set-group textarea{
      width:100%;padding:6px 11px;border:1px solid var(--primary-low,#d9d9d9);
      border-radius:6px;font-size:14px;box-sizing:border-box;
      background:var(--secondary,#fff);color:var(--primary,#262626);outline:none;}
    .ldp-ai-set-group input:focus,.ldp-ai-set-group textarea:focus{
      border-color:var(--tertiary,#1677ff);
      box-shadow:0 0 0 2px rgba(22,119,255,.1);}
    .ldp-ai-set-group textarea{height:90px;resize:vertical;font-family:inherit;}
    .ldp-ai-set-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;}
    .ldp-ai-set-row select{flex:1;padding:6px 8px;border:1px solid var(--primary-low,#d9d9d9);
      border-radius:6px;font-size:14px;height:32px;background:var(--secondary,#fff);
      color:var(--primary-medium,#595959);outline:none;min-width:0;}
    .ldp-ai-set-actions{display:flex;justify-content:flex-end;gap:8px;
      margin-top:16px;padding-top:12px;border-top:1px solid var(--primary-low,#f0f0f0);}
    .ldp-ai-set-actions button{padding:6px 20px;border:1px solid var(--primary-low,#d9d9d9);
      border-radius:6px;cursor:pointer;font-size:14px;height:34px;
      background:var(--secondary,#fff);color:var(--primary-medium,#595959);transition:all .2s;}
    .ldp-ai-set-actions button:hover{color:var(--tertiary,#1677ff);
      border-color:var(--tertiary,#1677ff);}
    .ldp-ai-set-actions .ldp-ai-set-save{background:var(--tertiary,#1677ff);
      color:#fff;border-color:var(--tertiary,#1677ff);}
    .ldp-ai-set-actions .ldp-ai-set-save:hover{background:#4096ff;border-color:#4096ff;}
    .ldp-ai-set-actions .ldp-ai-set-del{color:#ff4d4f;border-color:#ffccc7;}
    .ldp-ai-set-actions .ldp-ai-set-del:hover{background:#ff4d4f;color:#fff;border-color:#ff4d4f;}
    .ldp-ai-set-group input[type=range]{flex:1;width:auto;padding:0;border:none;
      box-shadow:none;height:24px;background:transparent;cursor:pointer;
      accent-color:var(--tertiary,#1677ff);}
    .ldp-ai-set-group input[type=range]:focus{border:none;box-shadow:none;}
    .ldp-ai-font-value{min-width:44px;text-align:right;font-size:13px;font-weight:600;
      color:var(--primary,#434343);font-variant-numeric:tabular-nums;flex:none;}

    /* 弹窗打开期间，将 Discourse 原生用户名片提升到 .ldp-overlay 之上、.ldp-lightbox 之下 */
    body.ldp-open #d-menu-portals:has([data-identifier="usercard"]),
    body.ldp-open .fk-d-menu[data-identifier="usercard"],
    body.ldp-open .fk-d-menu-modal[data-identifier="usercard"],
    body.ldp-open #user-card,
    body.ldp-open .user-card{
      z-index:2147483520 !important;
    }
    body.ldp-open .card-cloak.--visible{z-index:2147483510 !important;}
  `;
  document.head.appendChild(style);

  /* 字体大小设置：阅读弹窗正文与 AI 总结内容共用，范围 12-24px，默认 16px */
  (function applySavedFontSize() {
    const v = parseInt(GM_getValue('LDP_FONT_SIZE', '16'), 10);
    if (v >= 12 && v <= 24) {
      document.documentElement.style.setProperty('--ldp-font-size', v + 'px');
    }
  })();

  /* 图标 */
  const ICONS = {
    like: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
    reply: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    boost: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>',
    bookmark: '<path d="m19 21-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
    newTab: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    sparkles: '<path d="M12 3l1.9 5.8a2 2 0 0 0 1.3 1.3L21 12l-5.8 1.9a2 2 0 0 0-1.3 1.3L12 21l-1.9-5.8a2 2 0 0 0-1.3-1.3L3 12l5.8-1.9a2 2 0 0 0 1.3-1.3z"/>'
  };

  /* ============ 2. 工具函数 ============ */
  const esc = (s) => (s || '').replace(/[<>&]/g, (c) =>
      ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
  const escAttr = (s) => esc(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  function getUserProfileUrl(username) {
    if (!username || username === '未知') return '';
    return `${BASE}/u/${encodeURIComponent(username)}`;
  }

  function renderAvatarHtml(avatarSrc, username, imgClass, linkClass, extraImgAttrs = '') {
    if (!avatarSrc) return '';
    const altText = username ? escAttr(username) : '';
    const imgTag = `<img class="${imgClass}" src="${escAttr(avatarSrc)}" alt="${altText}"${extraImgAttrs}>`;
    const profileUrl = getUserProfileUrl(username);
    if (!profileUrl) return imgTag;
    const title = `查看 @${username} 的名片`;
    return `<a class="${linkClass}" href="${escAttr(profileUrl)}" ` +
        `data-user-card="${escAttr(username)}" title="${escAttr(title)}" ` +
        `aria-label="${escAttr(title)}">${imgTag}</a>`;
  }

  /* ============ 2.7 原生用户名片桥接 ============ */
  const UC_CARD_SEL = '.fk-d-menu[data-identifier="usercard"], ' +
      '.fk-d-menu-modal[data-identifier="usercard"], #user-card.show';
  let ucProxyAnchor = null;
  let ucLastTriggerEl = null;
  let ucOpenCheckTimer = 0;
  let ucCardOpenAtPointerDown = false;

  function getUserCardEl() {
    const cards = document.querySelectorAll(UC_CARD_SEL);
    for (const el of cards) {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' ||
          style.opacity === '0') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) return el;
    }
    return null;
  }

  function isUserCardOpen() {
    return !!getUserCardEl();
  }

  function cleanupUserCardProxy() {
    clearTimeout(ucOpenCheckTimer);
    ucOpenCheckTimer = 0;
    if (ucProxyAnchor) {
      ucProxyAnchor.remove();
      ucProxyAnchor = null;
    }
    ucLastTriggerEl = null;
  }

  function closeUserCard() {
    const cardEl = getUserCardEl();
    if (cardEl) {
      const cloak = document.querySelector('.card-cloak.--visible') ||
          cardEl.querySelector('.card-cloak');
      if (cloak) cloak.click();
      if (isUserCardOpen()) {
        document.dispatchEvent(new KeyboardEvent('keyup', {
          key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true,
        }));
      }
      if (isUserCardOpen()) {
        const evt = typeof PointerEvent === 'function'
            ? new PointerEvent('pointerdown', { bubbles: true, cancelable: true })
            : new MouseEvent('pointerdown', { bubbles: true, cancelable: true });
        document.body.dispatchEvent(evt);
      }
    }
    cleanupUserCardProxy();
  }

  function tryTriggerUserCardOnHost(host, username, profileUrl, rect) {
    const proxy = document.createElement('a');
    proxy.className = 'ldp-uc-proxy';
    proxy.setAttribute('data-user-card', username);
    proxy.setAttribute('href', profileUrl);
    proxy.setAttribute('tabindex', '-1');
    proxy.setAttribute('aria-hidden', 'true');
    proxy.style.cssText = [
      'position:fixed',
      'display:block',
      `left:${rect.left}px`,
      `top:${rect.top}px`,
      `width:${Math.max(rect.width, 1)}px`,
      `height:${Math.max(rect.height, 1)}px`,
      'opacity:0',
      'pointer-events:none',
      'margin:0',
      'padding:0',
      'border:0',
      'z-index:-1',
    ].join(';');

    host.appendChild(proxy);
    // 若宿主存在 transform，fixed 坐标会偏移，按实际 rect 校正一次
    const placed = proxy.getBoundingClientRect();
    const dx = placed.left - rect.left;
    const dy = placed.top - rect.top;
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
      proxy.style.left = `${rect.left - dx}px`;
      proxy.style.top = `${rect.top - dy}px`;
    }

    // 不能把 view 设为沙箱里的 window：油猴下它可能是 Proxy，MouseEvent 构造会抛异常。
    // 原生处理器接管后会阻止冒泡；若事件到达 window，则用 defaultPrevented 判断是否已接管。
    let reachedWindow = false;
    let preventedAtWindow = false;
    const preventFallbackNav = (evt) => {
      if (evt.target !== proxy) return;
      reachedWindow = true;
      preventedAtWindow = evt.defaultPrevented;
      if (!evt.defaultPrevented) evt.preventDefault();
    };
    window.addEventListener('click', preventFallbackNav);
    try {
      proxy.dispatchEvent(new MouseEvent('click', {
        bubbles: true, cancelable: true, button: 0,
      }));
    } finally {
      window.removeEventListener('click', preventFallbackNav);
    }

    if (!reachedWindow || preventedAtWindow) return proxy;
    proxy.remove();
    return null;
  }

  function openNativeUserCard(username, triggerEl) {
    const profileUrl = getUserProfileUrl(username);
    if (!profileUrl) return;

    if (ucLastTriggerEl === triggerEl && isUserCardOpen()) {
      closeUserCard();
      return;
    }

    cleanupUserCardProxy();

    const rect = triggerEl.getBoundingClientRect();
    const hosts = [
      document.querySelector('#main-outlet'),
      document.querySelector('.modal-container'),
      document.querySelector('#d-menu-portals'),
    ].filter((host, i, list) => host && list.indexOf(host) === i);

    let activeProxy = null;
    for (const host of hosts) {
      activeProxy = tryTriggerUserCardOnHost(host, username, profileUrl, rect);
      if (activeProxy) break;
    }

    if (!activeProxy) {
      window.open(profileUrl, '_blank', 'noopener,noreferrer');
      return;
    }

    ucProxyAnchor = activeProxy;
    ucLastTriggerEl = triggerEl;

    clearTimeout(ucOpenCheckTimer);
    ucOpenCheckTimer = setTimeout(() => {
      ucOpenCheckTimer = 0;
      if (!isUserCardOpen() && ucProxyAnchor === activeProxy) {
        console.warn('[LinuxDo 增强阅读] 未能唤起 Discourse 原生用户名片');
        cleanupUserCardProxy();
      }
    }, 3000);
  }

  window.addEventListener('pointerdown', () => {
    ucCardOpenAtPointerDown = isUserCardOpen();
    const anchorAtDown = ucProxyAnchor;
    if (!anchorAtDown) return;
    setTimeout(() => {
      if (ucProxyAnchor === anchorAtDown && !isUserCardOpen()) cleanupUserCardProxy();
    }, 450);
  }, true);

  function fmtTime(iso) {
    if (!iso) return '';
    const t = new Date(iso).getTime();
    if (isNaN(t)) return '';
    const diff = Date.now() - t;
    const min = 60000, hour = 60 * min, day = 24 * hour;
    if (diff < min) return '刚刚';
    if (diff < hour) return Math.floor(diff / min) + ' 分钟前';
    if (diff < day) return Math.floor(diff / hour) + ' 小时前';
    if (diff < 30 * day) return Math.floor(diff / day) + ' 天前';
    const d = new Date(t);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  const csrfToken = () =>
      (document.querySelector('meta[name="csrf-token"]') || {}).content || '';

  async function fetchJSON(url, signal) {
    const opt = {
      credentials: 'include', headers: { 'Accept': 'application/json' },
    };
    if (signal) opt.signal = signal;
    const res = await fetch(url, opt);
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    const cfMitigated = (res.headers.get('cf-mitigated') || '').toLowerCase();
    if (!res.ok) {
      const err = new Error('HTTP ' + res.status);
      err.status = res.status;
      if (res.status === 403) {
        if (cfMitigated === 'challenge' || !ct.includes('application/json')) {
          // Cloudflare 过盾拦截：返回 HTML 验证页而非 JSON
          err.isCfChallenge = true;
        } else {
          const data = await res.json().catch(() => null);
          err.discourseMessage = data && Array.isArray(data.errors) ? data.errors.join('；') : '';
          err.isPermissionDenied = true;
        }
      }
      throw err;
    }
    if (!ct.includes('application/json')) {
      // 极少数情况下 res.ok 但返回 HTML 验证页
      const err = new Error('安全验证已过期');
      err.status = res.status;
      err.isCfChallenge = true;
      throw err;
    }
    return res.json();
  }

  async function apiSend(url, method, params, extraHeaders) {
    const opt = {
      method,
      credentials: 'include',
      headers: Object.assign({
        'Accept': 'application/json',
        'X-CSRF-Token': csrfToken(),
        'X-Requested-With': 'XMLHttpRequest',
      }, extraHeaders || {}),
    };
    if (params instanceof FormData) {
      opt.body = params;
    } else if (params) {
      opt.headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
      opt.body = new URLSearchParams(params).toString();
    }
    const res = await fetch(url, opt);
    if (!res.ok) {
      let detail = '';
      try {
        const errData = await res.json();
        if (errData && Array.isArray(errData.errors) && errData.errors.length) {
          detail = errData.errors.join('；');
        } else if (errData && typeof errData.error === 'string') {
          detail = errData.error;
        }
      } catch (e) { }
      throw new Error(detail ? `HTTP ${res.status}：${detail}` : `HTTP ${res.status}`);
    }
    return res.json().catch(() => ({}));
  }

  async function ensureMe() {
    if (ME_USERNAME !== null) return ME_USERNAME;
    if (mePromiseInFlight) return mePromiseInFlight;
    mePromiseInFlight = (async () => {
      try {
        const s = await fetchJSON(`${BASE}/session/current.json`);
        ME_USERNAME = (s.current_user && s.current_user.username) || '';
        return ME_USERNAME;
      } catch (e) {
        // 失败时不写入 ME_USERNAME，保持 null 以便下次重试
        return '';
      } finally {
        mePromiseInFlight = null;
      }
    })();
    return mePromiseInFlight;
  }

  /* ============ 2.5 嵌套树 API 封装 ============ */
  /**
   * fetchNestedTree：获取话题的嵌套树形结构（权威树 API）。
   * @param {number} topicId - 话题 ID
   * @param {number} page - 分页号（0 表示第一页）
   * @returns {Promise<{roots: Array, has_more_roots: boolean, page: number, topic: object, opPost: object}>}
   */
  async function fetchNestedTree(topicId, page = 0, signal) {
    let url = `${BASE}/n/-/${topicId}.json?sort=old`;
    if (page > 0) url += `&page=${page}`;
    return await fetchJSON(url, signal);
  }

  /**
   * fetchAllTopicPosts：拉取话题的全部帖子（供 AI 总结使用，不依赖弹窗已渲染的 DOM）。
   * 先请求 /t/{id}.json 拿到完整 post ID 流，再对缺失的帖子按 PAGE_SIZE 分批补拉。
   * @param {number} topicId - 话题 ID
   * @param {function} [onProgress] - 进度回调 (doneBatches, totalBatches)
   * @returns {Promise<{title: string, posts: Array}>} 按 post_number 升序的全部帖子
   */
  async function fetchAllTopicPosts(topicId, onProgress, signal) {
    const meta = await fetchJSON(`${BASE}/t/${topicId}.json`, signal);
    const stream = (meta.post_stream && meta.post_stream.stream) || [];
    const postsById = new Map();
    (meta.post_stream.posts || []).forEach(p => postsById.set(p.id, p));

    const missing = stream.filter(id => !postsById.has(id));
    const batches = [];
    for (let i = 0; i < missing.length; i += PAGE_SIZE) {
      batches.push(missing.slice(i, i + PAGE_SIZE));
    }
    const totalBatches = batches.length;
    let nextIdx = 0;
    let done = 0;
    const runWorker = async () => {
      while (nextIdx < totalBatches) {
        const batch = batches[nextIdx++];
        if (signal && signal.aborted) throw new DOMException('Aborted', 'AbortError');
        const qs = batch.map(id => `post_ids[]=${id}`).join('&');
        const res = await fetchJSON(`${BASE}/t/${topicId}/posts.json?${qs}`, signal);
        (res.post_stream && res.post_stream.posts || []).forEach(p => postsById.set(p.id, p));
        done++;
        if (onProgress) onProgress(done, totalBatches);
      }
    };
    const workerCount = Math.min(3, totalBatches);
    const workers = [];
    for (let i = 0; i < workerCount; i++) workers.push(runWorker());
    await Promise.all(workers);
    const posts = Array.from(postsById.values())
      .sort((a, b) => a.post_number - b.post_number);
    return { title: meta.title || '', posts };
  }

  /**
   * fetchNestedChildren：获取指定帖子的所有直接回复（用于"展示更多"按钮）。
   * @param {number} topicId - 话题 ID
   * @param {number} postNumber - 帖子楼号
   * @returns {Promise<{children: Array, has_more: boolean, page: number}>}
   */
  async function fetchNestedChildren(topicId, postNumber, page = 0, signal) {
    const url = `${BASE}/n/-/${topicId}/children/${postNumber}.json?sort=old&page=${page}&depth=1`;
    return await fetchJSON(url, signal);
  }

  /**
   * fetchAllNestedChildren：读取指定父楼层的全部直接回复分页。
   * children API 会同时携带每条直接回复当前可用的下级 children，后续定位时
   * 再沿目标祖先链逐层补全，因此无需一次请求无限深度的整棵树。
   */
  async function fetchAllNestedChildren(topicId, postNumber, signal) {
    const children = [];
    const seenIds = new Set();
    let page = 0;

    for (let guard = 0; guard < 100; guard++) {
      const response = await fetchNestedChildren(topicId, postNumber, page, signal);
      const batch = Array.isArray(response.children) ? response.children : [];
      let added = 0;
      batch.forEach((post) => {
        if (seenIds.has(post.id)) return;
        seenIds.add(post.id);
        children.push(post);
        added++;
      });

      if (!response.has_more) return children;
      if (added === 0) throw new Error(`楼层 #${postNumber} 的子回复分页没有继续推进`);

      const responsePage = Number(response.page);
      page = Number.isFinite(responsePage) ? responsePage + 1 : page + 1;
    }

    throw new Error(`楼层 #${postNumber} 的子回复分页超过安全上限`);
  }

  /**
   * indexTree：递归将嵌套树数据索引到 idToPost Map。
   * @param {Array} posts - 帖子数组（可能包含 children）
   */
  function indexTree(posts) {
    if (!posts || !posts.length) return;
    posts.forEach(post => {
      idToPost.set(post.id, post);
      if (post.children && post.children.length > 0) {
        indexTree(post.children);
      }
    });
  }

  function indexPostsByNumber(posts, ctx) {
    if (!posts || !posts.length || !ctx.postMap) return;
    posts.forEach((post) => {
      ctx.postMap.set(post.post_number, post);
      if (post.children && post.children.length > 0) {
        indexPostsByNumber(post.children, ctx);
      }
    });
  }

  function likeInfo(p) {
    const like = (p.actions_summary || []).find((a) => a.id === 2) || {};
    return { count: like.count || 0, acted: !!like.acted, canAct: !!like.can_act };
  }

  /* ============ 2.5 通知链接解析 ============ */
  /**
   * 解析当前页面 URL 或传入的 href，提取 topicId 和可选的 targetPostNumber。
   * 支持格式：
   *   /t/slug/123           → topicId=123, target=null（首次/已读跳转）
   *   /t/slug/123/456       → topicId=123, target=456
   *   /t/123                → topicId=123
   *   /t/123/456            → topicId=123, target=456
   */
  function parseTopicHref(href) {
    if (!href) return null;
    // 带 slug：/t/slug/id  或  /t/slug/id/postNumber
    let m = href.match(/\/t\/[^/]+\/(\d+)(?:\/(\d+))?/);
    if (m) return { topicId: m[1], targetPostNumber: m[2] ? +m[2] : null };
    // 无 slug：/t/id  或  /t/id/postNumber
    m = href.match(/\/t\/(\d+)(?:\/(\d+))?/);
    if (m) return { topicId: m[1], targetPostNumber: m[2] ? +m[2] : null };
    return null;
  }

  /* ============ 2.6 Boosts 气泡渲染辅助 ============ */
  function renderBoosts(boosts) {
    if (!boosts || !boosts.length) return '';
    return boosts.map((b) => {
      const bAvatar = b.user && b.user.avatar_template
          ? BASE + b.user.avatar_template.replace('{size}', '36') : '';
      const bUsername = (b.user && b.user.username) || '';
      const canDel = !!b.can_delete;
      return `<div class="ldp-boost-bubble" data-boost-id="${b.id}">` +
          renderAvatarHtml(bAvatar, bUsername, 'ldp-b-avatar', 'ldp-b-avatar-link') +
          `<p>${b.cooked || ''}</p>` +
          (canDel ? `<button class="ldp-boost-del" title="删除此Boost">×</button>` : '') +
          `</div>`;
    }).join('');
  }

  /* ============ 3. 单图灯箱 ============ */
  function openLightbox(src) {
    if (!src) return;
    const lb = document.createElement('div');
    lb.className = 'ldp-lightbox';
    lb.innerHTML = `
      <button class="ldp-lb-x" title="关闭（Esc）">×</button>
      <div class="ldp-lb-stage"><img alt=""></div>`;
    const stage = lb.querySelector('.ldp-lb-stage');
    const img = lb.querySelector('.ldp-lb-stage img');
    img.src = src;
    const close = () => { lb.remove(); document.removeEventListener('keydown', onKey); };
    lb.ldpClose = close;
    function onKey(e) { if (e.key === 'Escape') close(); }
    lb.querySelector('.ldp-lb-x').addEventListener('click', close);
    img.addEventListener('click', (e) => { e.stopPropagation(); close(); });
    stage.addEventListener('click', (e) => { if (e.target === stage) close(); });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(lb);
  }

  function resolveOriginalSrc(imgEl) {
    const a = imgEl.closest('a.lightbox, a[href]');
    if (a && a.getAttribute('href')) {
      const href = a.getAttribute('href');
      if (/\.(png|jpe?g|gif|webp|bmp|avif)(\?|#|$)/i.test(href) || a.classList.contains('lightbox')) {
        return href;
      }
    }
    return imgEl.getAttribute('data-large-src') || imgEl.currentSrc || imgEl.src;
  }

  function activateVideoPlaceholder(container) {
    if (!container) return null;
    const existingVideo = container.querySelector('video');
    if (existingVideo) return existingVideo;

    const src = container.dataset.videoSrc;
    if (!src) return null;

    const video = document.createElement('video');
    video.src = src;
    video.controls = true;
    video.preload = 'metadata';
    video.playsInline = true;
    video.style.display = 'block';
    video.style.width = '100%';
    video.style.maxHeight = '70vh';
    video.style.background = '#000';

    container.classList.add('video-container', 'ldp-video-ready');
    container.style.cursor = '';
    container.replaceChildren(video);

    const playPromise = video.play();
    if (playPromise?.catch) playPromise.catch(() => {});
    return video;
  }

  /* ============ 4. 已读追踪器 ============ */
  function createReadTracker(topicId, scrollRoot) {
    const MAX_TICK_DELTA = 5000;
    const dwell = new Map();
    const reported = new Map();
    const visible = new Set();
    let lastTick = Date.now();
    let tickTimer = null, flushTimer = null;
    let flushing = false;
    let pendingFlush = false;

    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        const pn = +en.target.dataset.postNumber;
        if (!pn) return;
        const rootH = en.rootBounds ? en.rootBounds.height : scrollRoot.clientHeight;
        const minVisiblePx = Math.min(rootH || 200, 200);
        if (en.isIntersecting && (en.intersectionRatio >= 0.5 || en.intersectionRect.height >= minVisiblePx)) visible.add(pn);
        else visible.delete(pn);
      });
    }, { root: scrollRoot, threshold: [0, 0.1, 0.5] });

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') lastTick = Date.now();
    };

    const tick = () => {
      const now = Date.now();
      const rawDelta = now - lastTick;
      lastTick = now;
      if (document.visibilityState === 'visible' && rawDelta > 0) {
        const delta = Math.min(rawDelta, MAX_TICK_DELTA);
        visible.forEach((pn) => dwell.set(pn, (dwell.get(pn) || 0) + delta));
      }
    };

    const markRead = (pn) => {
      const node = scrollRoot.querySelector(`.ldp-post[data-post-number="${pn}"]`);
      if (node) node.classList.add('ldp-read');
    };

    const flush = async () => {
      if (flushing) { pendingFlush = true; return; }
      const params = { topic_id: topicId };
      let total = 0, any = false;
      dwell.forEach((ms, pn) => {
        if (ms < READ_THRESHOLD) return;
        const inc = ms - (reported.get(pn) || 0);
        if (inc <= 0) return;
        params[`timings[${pn}]`] = inc;
        total += inc;
        reported.set(pn, ms);
        any = true;
      });
      if (!any) return;
      params.topic_time = total;
      flushing = true;
      try {
        await apiSend(`${BASE}/topics/timings`, 'POST', params, { 'X-SILENCE-LOGGER': 'true' });
        Object.keys(params).forEach((k) => {
          const m = k.match(/^timings\[(\d+)\]$/);
          if (m) markRead(+m[1]);
        });
      } catch (e) {
        Object.keys(params).forEach((k) => {
          const m = k.match(/^timings\[(\d+)\]$/);
          if (m) reported.set(+m[1], (reported.get(+m[1]) || 0) - params[k]);
        });
      } finally {
        flushing = false;
        if (pendingFlush) {
          pendingFlush = false;
          flush();
        }
      }
    };

    return {
      observe(node) { if (node) io.observe(node); },
      start() {
        lastTick = Date.now();
        document.addEventListener('visibilitychange', onVisibilityChange);
        tickTimer = setInterval(tick, 1000);
        flushTimer = setInterval(flush, FLUSH_INTERVAL);
      },
      stop() {
        clearInterval(tickTimer);
        clearInterval(flushTimer);
        document.removeEventListener('visibilitychange', onVisibilityChange);
        io.disconnect();
        tick();
        flush();
      },
    };
  }


  /* ============ 6. 树形递归渲染 ============ */
  /**
   * renderNestedTree：递归渲染嵌套树结构。
   * @param {Array} posts - 帖子数组（可能包含 children）
   * @param {HTMLElement} container - DOM 容器
   * @param {object} ctx - 全局上下文
   * @param {number} depth - 当前树深度（用于缩进）
   */
  function renderNestedTree(posts, container, ctx, depth = 0) {
    if (!posts || !posts.length) return;
    const frag = document.createDocumentFragment();

    posts.forEach(post => {
      if (ctx.postMap) ctx.postMap.set(post.post_number, post);
      const node = renderPost(post, depth > 0, ctx, depth);
      frag.appendChild(node);
      ctx.tracker.observe(node);
      ctx.nodeMap.set(post.post_number, node);

      // 递归渲染子回复
      if (post.children && post.children.length > 0) {
        const childrenEl = node.querySelector('.ldp-children');
        renderNestedTree(post.children, childrenEl, ctx, depth + 1);
      }

      // 渲染"展示更多"按钮
      const remaining = (post.direct_reply_count || 0) - (post.children?.length || 0);
      if (remaining > 0) {
        renderLoadMoreButton(post, node, remaining, depth);
      }
    });
    container.appendChild(frag);
  }

  /**
   * renderLoadMoreButton：渲染"展示更多回复"按钮。
   * @param {object} post - 父帖子数据
   * @param {HTMLElement} node - 父帖子 DOM 节点
   * @param {number} remaining - 剩余未加载数量
   * @param {number} depth - 树深度
   */
  function renderLoadMoreButton(post, node, remaining, depth) {
    const actionsEl = node.querySelector(':scope > .ldp-sub-actions');
    if (!actionsEl) return;

    actionsEl.style.display = 'block';
    const btn = actionsEl.querySelector('.ldp-load-more-replies');
    if (btn) {
      btn.textContent = `展示更多回复（还剩 ${remaining} 条） ↓`;
    }
  }

  /* ============ 7. 楼层归位（已废弃，保留用于扁平流降级） ============ */
  function attachPost(p, ctx) {
    if (ctx.postMap) ctx.postMap.set(p.post_number, p);
    if (p.post_number === 1) {
      // 1 楼永久常驻：已存在则跳过（防止重复渲染）
      if (ctx.topicEl.querySelector('.ldp-post')) return;
      const node = renderPost(p, false, ctx);
      ctx.topicEl.appendChild(node);
      ctx.nodeMap.set(1, node);
      ctx.tracker.observe(node);
      return;
    }
    if (ctx.nodeMap.has(p.post_number)) return;

    const parentNum = p.reply_to_post_number;
    const node = renderPost(p, !!(parentNum && parentNum !== 1), ctx);
    ctx.nodeMap.set(p.post_number, node);

    const parentNode = parentNum && parentNum !== 1 ? ctx.nodeMap.get(parentNum) : null;
    if (parentNum && parentNum !== 1 && !parentNode) {
      ctx.pending.push({ num: p.post_number, parent: parentNum });
      ctx.commentsEl.appendChild(node);
    } else if (parentNode) {
      const childrenWrap = parentNode.querySelector(':scope > .ldp-children');
      if (childrenWrap) childrenWrap.appendChild(node);
      else ctx.commentsEl.appendChild(node);
    } else {
      ctx.commentsEl.appendChild(node);
    }
    ctx.tracker.observe(node);
    if (p.reply_count > 0) ctx.repliesIO.observe(node);
  }

  /* ============ 7. 渲染单条 ============ */
  /**
   * renderPost：渲染单个帖子节点。
   * @param {object} p - 帖子数据
   * @param {boolean} isReply - 是否是回复（已废弃，兼容性保留）
   * @param {object} ctx - 全局上下文
   * @param {number} depth - 树深度（用于缩进）
   */
  function renderPost(p, isReply, ctx, depth = 0) {
    // 检测已删除的评论（缺少作者信息或内容）
    const isDeleted = !p.username || !p.cooked || p.deleted_at;

    if (isDeleted) {
      // 渲染已删除评论的占位符
      const node = document.createElement('div');
      node.className = 'ldp-post ldp-reply';
      node.dataset.postId = p.id;
      node.dataset.postNumber = p.post_number;
      node.style.opacity = '0.5';
      node.innerHTML = `
        <div class="ldp-post-head">
          <span class="ldp-author" style="opacity: 0.5;">（帖子已被作者删除）</span>
          <span class="ldp-floor">#${p.post_number}</span>
        </div>
        <div class="ldp-children"></div>
      `;
      return node;
    }

    // 正常评论的渲染逻辑
    const avatar = p.avatar_template
        ? BASE + p.avatar_template.replace('{size}', '48') : '';
    const { count, acted, canAct } = likeInfo(p);
    const isOP = ctx.op && p.username === ctx.op;
    const isME = ME_USERNAME && p.username === ME_USERNAME;
    const time = fmtTime(p.created_at);

    const rawCooked = p.cooked || '';

    const boostsHtml = renderBoosts(p.boosts || []);
    const canBoost = p.can_boost === true;

    const node = document.createElement('div');
    node.className = 'ldp-post' + (depth > 0 ? ' ldp-reply' : '');
    node.dataset.postId = p.id;
    node.dataset.postNumber = p.post_number;
    node.innerHTML = `
      <div class="ldp-post-head">
        ${renderAvatarHtml(avatar, p.username, 'ldp-avatar', 'ldp-avatar-link', ' loading="lazy" decoding="async"')}
        <span class="ldp-author">${esc(p.name || p.username)}</span>
        <span class="ldp-user">@${esc(p.username)}</span>
        ${isOP ? '<span class="ldp-op">OP</span>' : ''}
        ${isME ? '<span class="ldp-me">ME</span>' : ''}
        ${time ? `<span class="ldp-time">· ${esc(time)}</span>` : ''}
        <span class="ldp-floor">#${p.post_number}</span>
      </div>
      <div class="ldp-content"></div>
      <div class="ldp-boosts-list">${boostsHtml}</div>
      <div class="ldp-boost-input-wrap">
        <input type="text" class="ldp-boost-input" maxlength="50"
          placeholder="Boost ${escAttr(p.username)}… (最多16字符)">
        <button class="ldp-boost-submit" title="发送">✓</button>
        <button class="ldp-boost-cancel" title="取消">×</button>
      </div>
      <div class="ldp-actions">
        <button class="ldp-btn ldp-like ${acted ? 'liked' : ''}"
          data-acted="${acted ? '1' : '0'}" ${canAct || acted ? '' : 'disabled'} title="点赞">
            <svg viewBox="0 0 24 24" style="width:14px;height:14px;vertical-align:middle;">${ICONS.like}</svg>
          <span class="ldp-like-count">${count}</span>
        </button>
        <button class="ldp-btn ldp-replybtn" title="回复">
            <svg viewBox="0 0 24 24" style="width:14px;height:14px;vertical-align:middle;">${ICONS.reply}</svg>
        </button>
        <button class="ldp-btn ldp-boost-btn" ${canBoost ? '' : 'disabled'} title="Boost">
          <svg viewBox="0 0 24 24" style="width:14px;height:14px;vertical-align:middle;">${ICONS.boost}</svg>
        </button>
      </div>
      <div class="ldp-children"></div>
      <div class="ldp-sub-loading">加载楼中楼中…</div>
      <div class="ldp-sub-actions"><button class="ldp-btn ldp-load-more-replies">展示更多回复 ↓</button></div>
    `;
    const contentEl = node.querySelector('.ldp-content');
    if (contentEl) {
      contentEl.innerHTML = rawCooked;
      contentEl.querySelectorAll('a[href]').forEach((a) => {
        const href = a.getAttribute('href') || '';
        const isImageLink = /\.(png|jpe?g|gif|webp|bmp|avif)(\?|#|$)/i.test(href);
        const isLightbox = a.classList.contains('lightbox');
        if (!isImageLink && !isLightbox) {
          if (!a.getAttribute('target')) a.setAttribute('target', '_blank');
          const prevRel = (a.getAttribute('rel') || '').split(/\s+/).filter(Boolean);
          ['noopener', 'noreferrer'].forEach((tok) => { if (prevRel.indexOf(tok) === -1) prevRel.push(tok); });
          a.setAttribute('rel', prevRel.join(' '));
        }
      });
    }
    if (rawCooked && rawCooked.indexOf('math') !== -1) renderMath(node);
    return node;
  }

  /* ============ 7.1 公式渲染（KaTeX） ============ */
  /**
   * Discourse 的 cooked 中公式只是 <span class="math"> / <div class="math">
   * 包裹的原始 LaTeX，真正的渲染由站点 discourse-math 插件在客户端完成；
   * 本脚本自建 DOM 绕过了该流程，因此需自行调用 KaTeX。
   * 优先复用站点已加载的 KaTeX（window.katex），否则加载站点自带资源，
   * 最后回退到 jsdelivr CDN（站点可能使用 MathJax 等其它渲染器）。
   */
  const KATEX_CDN_CSS = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css';
  const KATEX_CDN_JS = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js';
  const KATEX_CDN_MHCHEM = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/mhchem.min.js';
  let katexLoading = null;

  function loadAsset(kind, url) {
    return new Promise((resolve, reject) => {
      const selector = kind === 'css'
        ? 'link[rel="stylesheet"][href="' + url + '"]'
        : 'script[src="' + url + '"]';
      const existing = document.head.querySelector(selector);
      if (existing && existing.dataset.ldpLoaded === '1') { resolve(); return; }
      if (kind === 'css') {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = url;
        link.onload = () => { link.dataset.ldpLoaded = '1'; resolve(); };
        link.onerror = () => { link.remove(); reject(new Error('CSS 加载失败: ' + url)); };
        document.head.appendChild(link);
      } else {
        const script = document.createElement('script');
        script.src = url;
        script.onload = () => { script.dataset.ldpLoaded = '1'; resolve(); };
        script.onerror = () => { script.remove(); reject(new Error('JS 加载失败: ' + url)); };
        document.head.appendChild(script);
      }
    });
  }

  function loadKatex() {
    if (window.katex) return Promise.resolve();
    if (katexLoading) return katexLoading;
    katexLoading = (async () => {
      let loaded = false;
      try {
        // 1) 站点自带 KaTeX 资源（与 discourse-math 插件一致，同源最快）
        await loadAsset('css', `${BASE}/plugins/discourse-math/katex/katex.min.css`);
        await loadAsset('js', `${BASE}/plugins/discourse-math/katex/katex.min.js`);
        await loadAsset('js', `${BASE}/plugins/discourse-math/katex/mhchem.min.js`);
        loaded = !!window.katex;
      } catch (err) {
        loaded = false;
      }
      if (!loaded) {
        // 2) 站点未提供 KaTeX 时回退到公共 CDN
        await loadAsset('css', KATEX_CDN_CSS);
        await loadAsset('js', KATEX_CDN_JS);
        await loadAsset('js', KATEX_CDN_MHCHEM);
      }
      if (!window.katex) throw new Error('KaTeX 加载失败');
    })();
    katexLoading.catch(() => { katexLoading = null; });
    return katexLoading;
  }

  function renderMath(root) {
    const mathEls = root.querySelectorAll('.math');
    if (!mathEls.length) return;

    loadKatex().then(() => {
      mathEls.forEach((el) => {
        if (!el.isConnected || el.dataset.appliedKatex) return;
        el.dataset.appliedKatex = true;

        // 类名与选项对齐 discourse-math 插件，保证站点 KaTeX CSS 生效
        const isBlock = el.tagName === 'DIV';
        el.classList.add('math-container', isBlock ? 'block-math' : 'inline-math', 'katex-math');
        const text = el.textContent;
        el.textContent = '';
        try {
          window.katex.render(text, el, {
            trust: (context) => ['\\htmlId', '\\href'].includes(context.command),
            macros: {
              '\\eqref': '\\href{###1}{(\\text{#1})}',
              '\\ref': '\\href{###1}{\\text{#1}}',
              '\\label': '\\htmlId{#1}{}',
            },
            displayMode: isBlock,
            throwOnError: false,
          });
        } catch (err) {
          el.textContent = text; // 渲染失败时保留原始公式文本
        }
      });
    }).catch((err) => {
      console.warn('[LinuxDo 增强阅读] KaTeX 加载失败，公式将以文本显示:', err);
    });
  }

  /* ============ 8. 回复框 ============ */
  function ensureReplyBox(post) {
    let box = post.querySelector(':scope > .ldp-replybox');
    if (box) return box;
    const username = (post.querySelector(':scope > .ldp-post-head .ldp-user')?.textContent || '').replace(/^@/, '');
    box = document.createElement('div');
    box.className = 'ldp-replybox';
    box.innerHTML = `<textarea placeholder="回复 @${escAttr(username)} … (最少16个字符，Ctrl+Enter 发送)"></textarea><button type="button" class="ldp-send" title="Ctrl+Enter 发送">发送</button><span class="ldp-reply-tip">✓ 已发送</span>`;
    const textarea = box.querySelector('textarea');
    bindPasteEvent(textarea);
    const actions = post.querySelector(':scope > .ldp-actions');
    if (actions) actions.after(box);
    else post.appendChild(box);
    return box;
  }

  /* ============ 图片粘贴上传 ============ */
  async function uploadImage(file) {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('type', 'composer');
    formData.append('synchronous', 'true');
    return apiSend(`${BASE}/uploads.json`, 'POST', formData);
  }

  function insertAtCursor(textarea, text) {
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const val = textarea.value;
    textarea.value = val.substring(0, start) + text + val.substring(end);
    textarea.selectionStart = textarea.selectionEnd = start + text.length;
    textarea.focus();
  }

  function bindPasteEvent(textarea) {
    let uploadingCount = 0;
    let uploadSeq = 0;
    textarea.addEventListener('paste', async (e) => {
      const cb = e.clipboardData || (e.originalEvent && e.originalEvent.clipboardData);
      if (!cb || !cb.items) return;
      const items = cb.items;
      for (const item of items) {
        if (item.type.indexOf('image') !== -1) {
          e.preventDefault();
          const file = item.getAsFile();
          if (!file) continue;
          const seq = ++uploadSeq;
          const placeholder = `[正在上传图片 ${file.name} #${seq} ...]`;
          insertAtCursor(textarea, placeholder);
          uploadingCount++;
          textarea.classList.add('uploading');
          try {
            const res = await uploadImage(file);
            if (res && res.short_url) {
              const markdown = `![${res.original_filename}|${res.width}x${res.height}](${res.short_url})`;
              textarea.value = textarea.value.replace(placeholder, markdown);
            } else {
              throw new Error('上传返回数据异常');
            }
          } catch (err) {
            textarea.value = textarea.value.replace(placeholder, `[图片上传失败: ${err.message}]`);
          } finally {
            uploadingCount = Math.max(0, uploadingCount - 1);
            if (uploadingCount === 0) textarea.classList.remove('uploading');
          }
        }
      }
    });
  }

  /* ============ 9. 加载剩余子回复 ============ */
  /**
   * loadAllChildren：加载指定帖子的所有剩余子回复。
   * @param {number} postId - 帖子 ID
   * @param {number} postNumber - 帖子楼号
   * @param {HTMLElement} button - "展示更多"按钮
   * @param {object} ctx - 全局上下文
   */
  async function loadAllChildren(postId, postNumber, button, ctx, silent = false) {
    if (button) {
      button.disabled = true;
      button.textContent = '加载中...';
    }

    try {
      const children = await fetchAllNestedChildren(ctx.topicId, postNumber, ctx.abortSignal);
      if (ctx.abortSignal && ctx.abortSignal.aborted) return [];
      const postNode = ctx.nodeMap.get(postNumber)
          || button?.closest('.ldp-post');
      if (!postNode) throw new Error(`父楼层 #${postNumber} 尚未渲染`);
      if (!postNode.isConnected) return [];

      const post = ctx.postMap?.get(postNumber) || idToPost.get(postId);
      if (post) post.children = children;
      indexTree(children);
      indexPostsByNumber(children, ctx);

      // 清理扁平窗口中可能临时挂在顶层的重复节点；随后用权威嵌套数据重建子树。
      const childNumbers = new Set();
      const collectNumbers = (items) => items.forEach((item) => {
        childNumbers.add(item.post_number);
        if (item.children?.length) collectNumbers(item.children);
      });
      collectNumbers(children);
      childNumbers.forEach((postNum) => {
        const oldNode = ctx.nodeMap.get(postNum);
        if (oldNode) oldNode.remove();
        ctx.nodeMap.delete(postNum);
      });
      if (ctx.pending) {
        ctx.pending = ctx.pending.filter((item) => !childNumbers.has(item.num));
      }

      const childrenEl = postNode.querySelector(':scope > .ldp-children');
      // 清空子容器前移除旧的节点映射，避免残留已脱离 DOM 的引用
      childrenEl.querySelectorAll('.ldp-post[data-post-number]').forEach((el) => {
        const pn = +el.dataset.postNumber;
        if (pn && ctx.nodeMap.get(pn) === el) ctx.nodeMap.delete(pn);
      });
      childrenEl.innerHTML = '';

      let parentDepth = 0;
      let cursor = postNode.parentElement;
      while (cursor && cursor !== ctx.commentsEl) {
        if (cursor.classList.contains('ldp-children')) parentDepth++;
        cursor = cursor.parentElement;
      }
      renderNestedTree(children, childrenEl, ctx, parentDepth + 1);

      const actionsEl = postNode.querySelector(':scope > .ldp-sub-actions');
      if (actionsEl) actionsEl.style.display = 'none';
      if (button) button.remove();
      return children;
    } catch (e) {
      if (e && e.name === 'AbortError') {
        if (silent) throw e;
        return [];
      }
      if (button) {
        button.disabled = false;
        button.textContent = '展示更多回复 ↓';
      }
      if (!silent) {
        alert('加载失败：' + e.message);
        return [];
      }
      throw e;
    }
  }

  /* ============ 9. 楼层归位辅助函数 ============ */
  /**
   * reflowPending：重新组织等待父节点的帖子。
   * 当子帖子的父节点还未渲染时，会先放到 pending 数组，
   * 父节点渲染后调用此函数重新组织DOM结构。
   */
  function reflowPending(ctx) {
    if (!ctx.pending || !ctx.pending.length) return;
    const rest = [];
    ctx.pending.forEach((it) => {
      const child = ctx.nodeMap.get(it.num);
      const parent = ctx.nodeMap.get(it.parent);
      if (child && parent) {
        const childrenWrap = parent.querySelector(':scope > .ldp-children');
        if (childrenWrap) childrenWrap.appendChild(child);
      } else {
        rest.push(it);
      }
    });
    ctx.pending = rest;
  }

  /* ============ 10. 事件委托 ============ */
  function bindActions(modal, ctx) {
    modal.addEventListener('click', async (e) => {
      const videoPlaceholder = e.target.closest('.video-placeholder-container[data-video-src]');
      if (videoPlaceholder && !videoPlaceholder.querySelector('video')) {
        e.preventDefault();
        e.stopPropagation();
        activateVideoPlaceholder(videoPlaceholder);
        return;
      }

      const avatarLink = e.target.closest(
          'a.ldp-avatar-link[data-user-card], a.ldp-b-avatar-link[data-user-card]');
      if (avatarLink) {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const username = avatarLink.dataset.userCard;
        if (username) openNativeUserCard(username, avatarLink);
        return;
      }

      const anchor = e.target.closest('a');
      if (anchor && anchor.target === '_blank') return;

      const img = e.target.closest('.ldp-content img');
      if (img) { e.preventDefault(); e.stopPropagation(); openLightbox(resolveOriginalSrc(img)); return; }

      const moreBtn = e.target.closest('.ldp-load-more-replies');
      if (moreBtn) {
        const post = moreBtn.closest('.ldp-post');
        const postId = +post.dataset.postId;
        const postNumber = +post.dataset.postNumber;
        await loadAllChildren(postId, postNumber, moreBtn, ctx);
        return;
      }

      const postNode = e.target.closest('.ldp-post');
      if (!postNode) return;
      const postId = postNode.dataset.postId, postNumber = +postNode.dataset.postNumber;

      const likeBtn = e.target.closest('.ldp-like');
      if (likeBtn && !likeBtn.disabled) {
        const countEl = likeBtn.querySelector('.ldp-like-count'), acted = likeBtn.dataset.acted === '1';
        const modalEl = modal;
        const fLikeBtn = postNumber === 1 ? modalEl.querySelector('.ldp-f-like') : null;
        const fLikePrevDisabled = fLikeBtn ? fLikeBtn.disabled : null;
        likeBtn.disabled = true;
        if (fLikeBtn) fLikeBtn.disabled = true;
        try {
          let nextCount = +countEl.textContent;
          if (!acted) {
            await apiSend(`${BASE}/post_actions`, 'POST', { id: postId, post_action_type_id: 2, flag_topic: false });
            nextCount += 1;
          } else {
            await apiSend(`${BASE}/post_actions/${postId}?post_action_type_id=2`, 'DELETE');
            nextCount = Math.max(0, nextCount - 1);
          }
          if (postNumber === 1) {
            syncOpLikeUI(modalEl, !acted, nextCount);
          } else {
            likeBtn.classList.toggle('liked', !acted);
            likeBtn.dataset.acted = acted ? '0' : '1';
            countEl.textContent = nextCount;
          }
        } catch (err) {
          alert('操作失败：' + err.message);
        } finally {
          likeBtn.disabled = false;
          if (fLikeBtn) fLikeBtn.disabled = fLikePrevDisabled === null ? false : fLikePrevDisabled;
        }
        return;
      }

      const replyBtn = e.target.closest('.ldp-replybtn');
      if (replyBtn) {
        const box = ensureReplyBox(postNode);
        box.classList.toggle('open');
        if (box.classList.contains('open')) box.querySelector('textarea').focus();
        return;
      }

      const boostBtn = e.target.closest('.ldp-boost-btn');
      if (boostBtn && !boostBtn.disabled) {
        const wrap = postNode.querySelector(':scope > .ldp-boost-input-wrap');
        if (!wrap) return;
        const opening = !wrap.classList.contains('open');
        wrap.classList.toggle('open', opening);
        if (opening) wrap.querySelector('.ldp-boost-input').focus();
        return;
      }

      const boostCancel = e.target.closest('.ldp-boost-cancel');
      if (boostCancel) {
        const wrap = boostCancel.closest('.ldp-boost-input-wrap');
        if (wrap) { wrap.classList.remove('open'); wrap.querySelector('.ldp-boost-input').value = ''; }
        return;
      }

      const boostSubmit = e.target.closest('.ldp-boost-submit');
      if (boostSubmit && !boostSubmit.disabled) {
        const wrap = boostSubmit.closest('.ldp-boost-input-wrap');
        const input = wrap && wrap.querySelector('.ldp-boost-input');
        const raw = input ? input.value.trim() : '';
        if (!raw) { input && input.focus(); return; }
        if (raw.length > 16) { alert('Boost内容不能超过16个字符'); return; }
        boostSubmit.disabled = true;
        try {
          const res = await apiSend(`${BASE}/discourse-boosts/posts/${postId}/boosts`, 'POST', { raw });
          if (res && res.id) {
            const listEl = postNode.querySelector(':scope > .ldp-boosts-list');
            if (listEl) {
              const bAvatar = res.user && res.user.avatar_template
                  ? BASE + res.user.avatar_template.replace('{size}', '36') : '';
              const bUsername = (res.user && res.user.username) || ME_USERNAME || '';
              const newBubble = document.createElement('div');
              newBubble.className = 'ldp-boost-bubble ldp-flash';
              newBubble.dataset.boostId = res.id;
              newBubble.innerHTML =
                  renderAvatarHtml(bAvatar, bUsername, 'ldp-b-avatar', 'ldp-b-avatar-link') +
                  `<p>${res.cooked || ''}</p>` +
                  `<button class="ldp-boost-del" title="删除此Boost">×</button>`;
              listEl.appendChild(newBubble);
            }
            input.value = '';
            wrap.classList.remove('open');
            const btn = postNode.querySelector(':scope > .ldp-actions > .ldp-boost-btn');
            if (btn) btn.disabled = true;
            if (postNumber === 1) {
              const fBoost = ctx.scrollRoot.closest('.ldp-modal').querySelector('.ldp-f-boost');
              if (fBoost) { fBoost.disabled = true; fBoost.style.opacity = '0.4'; }
            }
          }
        } catch (err) { alert('发射失败：' + err.message); }
        finally { boostSubmit.disabled = false; }
        return;
      }

      const boostDel = e.target.closest('.ldp-boost-del');
      if (boostDel) {
        const bubble = boostDel.closest('.ldp-boost-bubble');
        const boostId = bubble && bubble.dataset.boostId;
        if (!boostId) return;
        try {
          await apiSend(`${BASE}/discourse-boosts/boosts/${boostId}`, 'DELETE');
          bubble.remove();
          const btn = postNode.querySelector(':scope > .ldp-actions > .ldp-boost-btn');
          if (btn) btn.disabled = false;
          if (postNumber === 1) {
            const fBoost = ctx.scrollRoot.closest('.ldp-modal').querySelector('.ldp-f-boost');
            if (fBoost) { fBoost.disabled = false; fBoost.style.opacity = '1'; }
          }
        } catch (err) { alert('删除失败：' + err.message); }
        return;
      }

      const sendBtn = e.target.closest('.ldp-send');
      if (sendBtn) {
        const box = sendBtn.closest('.ldp-replybox'),
            textarea = box.querySelector('textarea'),
            raw = textarea.value.trim();
        if (textarea.classList.contains('uploading')) { alert('图片正在上传中，请稍后再发送'); return; }
        if (!raw) return;
        if (raw.length < 16) { alert('帖子必须至少为16个字符'); return; }
        sendBtn.disabled = true;
        sendBtn.textContent = '发送中…';
        try {
          const data = await apiSend(`${BASE}/posts`, 'POST', {
            raw,
            topic_id: ctx.topicId,
            reply_to_post_number: postNumber,
            nested_post: true,
          });
          const postData = data && data.post ? data.post : data;
          if (postData && postData.cooked) {
            const isTopLevel = postNumber === 1;
            const newPost = {
              id: postData.id,
              post_number: postData.post_number,
              username: postData.username || ME_USERNAME,
              name: postData.name,
              avatar_template: postData.avatar_template,
              cooked: postData.cooked,
              created_at: postData.created_at || new Date().toISOString(),
              reply_to_post_number: postNumber,
              actions_summary: [],
              boosts: [],
              can_boost: true,
            };
            const newNode = renderPost(newPost, !isTopLevel, ctx, isTopLevel ? 0 : 1);
            newNode.classList.add('ldp-flash');
            if (isTopLevel) {
              ctx.commentsEl.prepend(newNode);
              newNode.scrollIntoView({ behavior: 'smooth', block: 'center' });
            } else {
              const childrenContainer = postNode.querySelector(':scope > .ldp-children');
              if (childrenContainer) {
                childrenContainer.prepend(newNode);
              } else {
                console.warn('Parent post has no .ldp-children container');
              }
            }
            ctx.nodeMap.set(newPost.post_number, newNode);
            if (ctx.postMap) ctx.postMap.set(newPost.post_number, newPost);
            if (newPost.id) idToPost.set(newPost.id, newPost);
            ctx.tracker.observe(newNode);
            ctx.totalComments = (ctx.totalComments || 0) + 1;
            updateCommentsHeader(ctx);
            const tip = box.querySelector('.ldp-reply-tip');
            if (tip) { tip.classList.add('show'); setTimeout(() => tip.classList.remove('show'), 1500); }
            box.classList.remove('open');
            textarea.value = '';
          }
        } catch (err) {
          alert('回复失败：' + err.message);
        } finally {
          sendBtn.disabled = false;
          sendBtn.textContent = '发送';
        }
        return;
      }
    });

    // Boost 输入框按 Enter 直接发送；回复框按 Ctrl/Cmd+Enter 发送（输入法组字中的 Enter 不触发）
    modal.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229 || e.repeat) return;
      const input = e.target.closest('.ldp-boost-input');
      if (input) {
        e.preventDefault();
        const wrap = input.closest('.ldp-boost-input-wrap');
        const submit = wrap && wrap.querySelector('.ldp-boost-submit');
        if (submit && !submit.disabled) submit.click();
        return;
      }
      const textarea = e.target.closest('.ldp-replybox textarea');
      if (!textarea) return;
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      e.preventDefault();
      e.stopPropagation();
      if (textarea.classList.contains('uploading')) return;
      const box = textarea.closest('.ldp-replybox');
      const sendBtn = box && box.querySelector('.ldp-send');
      if (sendBtn && !sendBtn.disabled) sendBtn.click();
    });
  }

  /* ============ 12. 收藏 ============ */
  function bindBookmark(btn, topic) {
    let bookmarked = !!topic.bookmarked, bookmarkId = topic.bookmark_id || null;
    const sync = () => { btn.classList.toggle('bookmarked', bookmarked); };
    sync();
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        if (!bookmarked) {
          const data = await apiSend(`${BASE}/bookmarks`, 'POST', { bookmarkable_id: topic.id, bookmarkable_type: 'Topic' });
          bookmarkId = data && data.id ? data.id : bookmarkId; bookmarked = true;
        } else if (bookmarkId) {
          await apiSend(`${BASE}/bookmarks/${bookmarkId}`, 'DELETE'); bookmarked = false; bookmarkId = null;
        } else {
          await apiSend(`${BASE}/t/${topic.id}/remove_bookmarks`, 'PUT'); bookmarked = false;
        }
        sync();
      } catch (err) { alert('收藏操作失败：' + err.message); } finally { btn.disabled = false; }
    });
  }

  // 统一同步底部点赞按钮与 1 楼正文点赞按钮的状态与计数
  function syncOpLikeUI(modalEl, liked, count) {
    if (!modalEl) return;
    const fBtn = modalEl.querySelector('.ldp-f-like');
    const fCount = modalEl.querySelector('.ldp-f-like-count');
    if (fBtn) {
      fBtn.classList.toggle('liked', !!liked);
      fBtn.dataset.acted = liked ? '1' : '0';
      if (fCount) fCount.textContent = count;
    }
    const opLike = modalEl.querySelector('.ldp-topic .ldp-post[data-post-number="1"] > .ldp-actions > .ldp-like');
    if (opLike) {
      opLike.classList.toggle('liked', !!liked);
      opLike.dataset.acted = liked ? '1' : '0';
      const opCount = opLike.querySelector('.ldp-like-count');
      if (opCount) opCount.textContent = count;
    }
  }

  function bindFooterLike(btn, countEl, opPost) {
    if (!opPost) { btn.disabled = true; return; }
    const { count, acted, canAct } = likeInfo(opPost);
    btn.dataset.acted = acted ? '1' : '0';
    countEl.textContent = count;
    btn.classList.toggle('liked', !!acted);
    btn.disabled = !(canAct || acted);
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      const modalEl = btn.closest('.ldp-modal');
      const curActed = btn.dataset.acted === '1';
      const opLikeEl = modalEl ? modalEl.querySelector('.ldp-topic .ldp-post[data-post-number="1"] > .ldp-actions > .ldp-like') : null;
      const opLikePrevDisabled = opLikeEl ? opLikeEl.disabled : null;
      btn.disabled = true;
      if (opLikeEl) opLikeEl.disabled = true;
      try {
        let nextCount = +countEl.textContent;
        if (!curActed) {
          await apiSend(`${BASE}/post_actions`, 'POST', { id: opPost.id, post_action_type_id: 2, flag_topic: false });
          nextCount += 1;
        } else {
          await apiSend(`${BASE}/post_actions/${opPost.id}?post_action_type_id=2`, 'DELETE');
          nextCount = Math.max(0, nextCount - 1);
        }
        syncOpLikeUI(modalEl, !curActed, nextCount);
      } catch (err) {
        alert('操作失败：' + err.message);
      } finally {
        btn.disabled = false;
        if (opLikeEl) opLikeEl.disabled = opLikePrevDisabled === null ? false : opLikePrevDisabled;
      }
    });
  }

  function updateCommentsHeader(ctx) {
    if (ctx.countEl) ctx.countEl.textContent = ctx.totalComments ? `（${ctx.totalComments}）` : '';
    if (ctx.emptyEl) ctx.emptyEl.style.display = ctx.totalComments ? 'none' : '';
    if (ctx.footerReplyCountEl) ctx.footerReplyCountEl.textContent = ctx.totalComments || 0;
  }

  /* ============ 13. 定位：递归展开楼中楼并高亮目标 ============ */
  function waitForScrollEnd(el, timeoutMs = 1200) {
    const IDLE_MS = 120;
    return new Promise((resolve) => {
      let done = false;
      let idleTimer = null;
      const finish = () => {
        if (done) return;
        done = true;
        el.removeEventListener('scroll', onScroll);
        clearTimeout(idleTimer);
        clearTimeout(safety);
        resolve();
      };
      const onScroll = () => {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(finish, IDLE_MS);
      };
      el.addEventListener('scroll', onScroll, { passive: true });
      idleTimer = setTimeout(finish, IDLE_MS);
      const safety = setTimeout(finish, timeoutMs);
    });
  }

  function resolveTargetPostNumber(targetPostNumber, posts) {
    const target = Number(targetPostNumber);
    if (!Number.isFinite(target) || target <= 1) return targetPostNumber;

    const availableNumbers = (posts || [])
        .map((post) => Number(post?.post_number))
        .filter((postNumber) => Number.isFinite(postNumber) && postNumber >= 1)
        .sort((a, b) => a - b);
    if (!availableNumbers.length || availableNumbers.includes(target)) return target;

    // Discourse 删除或隐藏回复后楼号可能不连续。优先定位到下一个
    // 实际可见的楼层；如果已经到末尾，则回退到最近的前一楼。
    return availableNumbers.find((postNumber) => postNumber > target)
        ?? availableNumbers[availableNumbers.length - 1];
  }

  async function fetchPostForLocate(topicId, postNumber, ctx, signal) {
    const cached = ctx.postMap?.get(postNumber);
    if (cached) return cached;

    const data = await fetchJSON(`${BASE}/t/${topicId}.json?post_number=${postNumber}`, signal);
    const posts = data.post_stream?.posts || [];
    posts.forEach((post) => {
      if (ctx.postMap) ctx.postMap.set(post.post_number, post);
      idToPost.set(post.id, post);
    });
    return posts.find((post) => post.post_number === postNumber) || null;
  }

  function ensurePostPlacement(post, ctx) {
    if (!post || post.post_number === 1) return ctx.nodeMap.get(1) || null;

    if (ctx.postMap) ctx.postMap.set(post.post_number, post);
    idToPost.set(post.id, post);

    let node = ctx.nodeMap.get(post.post_number);
    if (!node) {
      attachPost(post, ctx);
      reflowPending(ctx);
      node = ctx.nodeMap.get(post.post_number);
    }
    if (!node) return null;

    const parentNumber = +post.reply_to_post_number || 1;
    if (parentNumber > 1) {
      const parentNode = ctx.nodeMap.get(parentNumber);
      const childrenEl = parentNode?.querySelector(':scope > .ldp-children');
      if (childrenEl && node.parentElement !== childrenEl) childrenEl.appendChild(node);
    } else if (node.parentElement !== ctx.commentsEl) {
      ctx.commentsEl.appendChild(node);
    }
    return node;
  }

  async function expandTargetAncestorChain(targetPostNumber, ctx) {
    const targetPost = await fetchPostForLocate(ctx.topicId, targetPostNumber, ctx, ctx.abortSignal);
    if (!targetPost) throw new Error(`未找到目标楼层 #${targetPostNumber}`);

    const chain = [targetPost];
    const seen = new Set([targetPostNumber]);
    let current = targetPost;

    while (+current.reply_to_post_number > 1) {
      const parentNumber = +current.reply_to_post_number;
      if (seen.has(parentNumber)) throw new Error('楼中楼祖先链存在循环引用');
      seen.add(parentNumber);

      const parent = await fetchPostForLocate(ctx.topicId, parentNumber, ctx, ctx.abortSignal);
      if (!parent) throw new Error(`未找到父楼层 #${parentNumber}`);
      chain.unshift(parent);
      current = parent;
    }

    // 从最外层父回复向目标逐层展开，确保多层楼中楼的每一级 DOM 都已就位。
    for (let i = 0; i < chain.length; i++) {
      const post = ctx.postMap?.get(chain[i].post_number) || chain[i];
      ensurePostPlacement(post, ctx);

      const childOnPath = chain[i + 1];
      if (!childOnPath) continue;

      await loadAllChildren(post.id, post.post_number, null, ctx, true);
      const refreshedChild = ctx.postMap?.get(childOnPath.post_number) || childOnPath;
      ensurePostPlacement(refreshedChild, ctx);
      reflowPending(ctx);
    }

    return ctx.nodeMap.get(targetPostNumber) || null;
  }

  async function locatePost(targetPostNumber, ctx) {
    if (!targetPostNumber || targetPostNumber <= 1) return false;
    await new Promise((resolve) => requestAnimationFrame(resolve));

    let targetNode = ctx.nodeMap.get(targetPostNumber);
    let locateError = null;
    try {
      targetNode = await expandTargetAncestorChain(targetPostNumber, ctx) || targetNode;
    } catch (error) {
      if (error && error.name === 'AbortError') throw error;
      // 嵌套接口不可用时保留 1.3.0 原有的扁平定位作为降级路径。
      locateError = error;
      targetNode = ctx.nodeMap.get(targetPostNumber)
          || (targetNode?.isConnected ? targetNode : null);
    }

    if (!targetNode || targetNode.isConnected === false) {
      const reason = locateError?.message ? `：${locateError.message}` : '';
      console.warn(`[LinuxDo 增强阅读] 目标楼层 #${targetPostNumber} 不可见，无法定位${reason}`);
      return false;
    }

    await new Promise((resolve) => requestAnimationFrame(resolve));
    if (ctx.abortSignal && ctx.abortSignal.aborted) return false;
    targetNode.scrollIntoView({ behavior: 'smooth', block: 'center' });
    await waitForScrollEnd(ctx.scrollRoot);

    const flashObserver = new IntersectionObserver((entries, observer) => {
      const visibleEntry = entries.find((entry) =>
          entry.isIntersecting && (entry.intersectionRatio >= 0.5 || entry.intersectionRect.height >= 80)
      );
      if (!visibleEntry) return;

      observer.disconnect();
      const node = visibleEntry.target;
      node.classList.remove('ldp-flash');
      void node.offsetWidth;
      node.classList.add('ldp-flash');
      setTimeout(() => node.classList.remove('ldp-flash'), 1700);
    }, { root: ctx.scrollRoot, threshold: [0.1, 0.5] });
    flashObserver.observe(targetNode);
    setTimeout(() => flashObserver.disconnect(), 1500);
    return true;
  }

  function createFloorNavigator(nav, scrollRoot, topicId) {
    const thumb = nav.querySelector('.ldp-slider-thumb');
    const tip = nav.querySelector('.ldp-slider-tip');
    const track = nav.querySelector('.ldp-slider-track');
    const modal = nav.parentElement;
    let currentFloor = 1;
    let totalFloors = 1;
    let dragging = false;
    let scrollRaf = 0;
    let suppressClick = false;
    let resizeHandler = null;
    let mutationObserver = null;
    let mutationTimer = null;
    let geometryTimer = null;

    const updateGeometry = () => {
      const bodyRect = scrollRoot.getBoundingClientRect();
      const modalRect = modal.getBoundingClientRect();
      nav.style.top = `${bodyRect.top - modalRect.top}px`;
      nav.style.bottom = `${modalRect.bottom - bodyRect.bottom}px`;
    };

    const currentFloorAt = () => {
      if (scrollRoot.scrollTop <= 2) return 1;
      const rootRect = scrollRoot.getBoundingClientRect();
      const probeY = rootRect.top + Math.min(rootRect.height * 0.35, 260);
      const heads = scrollRoot.querySelectorAll('.ldp-post-head');
      if (!heads.length) return 1;
      let bestTop = -Infinity;
      let bestFloor = NaN;
      let firstTop = Infinity;
      let firstFloor = NaN;
      for (let i = 0; i < heads.length; i++) {
        const head = heads[i];
        const floor = Number(head.closest('.ldp-post')?.dataset.postNumber);
        if (!Number.isFinite(floor)) continue;
        const top = head.getBoundingClientRect().top;
        if (top < firstTop) {
          firstTop = top;
          firstFloor = floor;
        }
        if (top <= probeY && top > bestTop) {
          bestTop = top;
          bestFloor = floor;
        }
      }
      if (Number.isFinite(bestFloor)) return bestFloor;
      return Number.isFinite(firstFloor) ? firstFloor : 1;
    };

    const floorFromRatio = (ratio) => Math.max(
      1, Math.min(totalFloors, Math.round(1 + ratio * (totalFloors - 1)))
    );

    const setThumbContent = (floor) => {
      let currentEl = thumb.querySelector('.ldp-slider-current');
      if (!currentEl) {
        thumb.innerHTML =
          '<span class="ldp-slider-current"></span>' +
          '<span class="ldp-slider-sep"></span>' +
          '<span class="ldp-slider-total"></span>';
        currentEl = thumb.querySelector('.ldp-slider-current');
      }
      currentEl.textContent = String(floor);
      const totalEl = thumb.querySelector('.ldp-slider-total');
      if (totalEl) totalEl.textContent = String(totalFloors);
    };

    const paint = (floor, showTip = false) => {
      currentFloor = Math.max(1, Math.min(totalFloors, Number(floor) || 1));
      const ratio = totalFloors > 1 ? (currentFloor - 1) / (totalFloors - 1) : 0;
      const trackTop = track.offsetTop || 34;
      const trackHeight = track.offsetHeight || Math.max(0, nav.clientHeight - 68);
      const y = trackTop + Math.max(0, Math.min(1, ratio)) * trackHeight;
      thumb.style.top = `${y}px`;
      setThumbContent(currentFloor);
      tip.textContent = `#${currentFloor}`;
      tip.style.top = `${y}px`;
      if (showTip) tip.classList.add('show');
    };

    const updateThumbPosition = () => {
      scrollRaf = 0;
      if (dragging || nav.hidden) return;
      if (!scrollRoot.querySelector('.ldp-post[data-post-number]')) return;
      paint(currentFloorAt());
    };

    const onScroll = () => {
      if (!scrollRaf) scrollRaf = requestAnimationFrame(updateThumbPosition);
    };

    const navigateToFloor = (floor) => {
      const targetFloor = floorFromRatio(Math.max(0, Math.min(1,
        (floor - 1) / Math.max(1, totalFloors - 1))));
      if (targetFloor === currentFloor) {
        paint(currentFloor);
        return;
      }
      // 复用现有目标楼层逻辑：窗口加载、楼号修正、祖先链展开和高亮均由 openModal 完成。
      openModal(topicId, targetFloor);
    };

    let lastTargetFloor = 1;
    const onPointerMove = (event) => {
      if (!dragging) return;
      event.preventDefault();
      const rect = track.getBoundingClientRect();
      if (!rect.height) return;
      const navRect = nav.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
      lastTargetFloor = floorFromRatio(ratio);
      const y = rect.top - navRect.top + ratio * rect.height;
      thumb.style.top = `${y}px`;
      setThumbContent(lastTargetFloor);
      tip.textContent = `#${lastTargetFloor}`;
      tip.style.top = `${y}px`;
      tip.classList.add('show');
    };

    const onPointerUp = (event) => {
      if (!dragging) return;
      dragging = false;
      suppressClick = true;
      nav.classList.remove('dragging');
      thumb.style.cursor = 'grab';
      tip.classList.remove('show');
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerup', onPointerUp);
      document.removeEventListener('pointercancel', onPointerUp);
      if (event && event.type === 'pointercancel') {
        paint(currentFloor);
        return;
      }
      navigateToFloor(lastTargetFloor);
    };

    thumb.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      event.stopPropagation();
      dragging = true;
      lastTargetFloor = currentFloor;
      nav.classList.add('dragging');
      thumb.style.cursor = 'grabbing';
      tip.classList.add('show');
      document.addEventListener('pointermove', onPointerMove);
      document.addEventListener('pointerup', onPointerUp);
      document.addEventListener('pointercancel', onPointerUp);
    });

    nav.addEventListener('click', (event) => {
      if (suppressClick) { suppressClick = false; return; }
      if (event.target.closest('.ldp-slider-thumb')) return;
      const rect = track.getBoundingClientRect();
      if (!rect.height) return;
      const ratio = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
      navigateToFloor(floorFromRatio(ratio));
    });

    scrollRoot.addEventListener('scroll', onScroll, { passive: true });
    mutationObserver = new MutationObserver((mutations) => {
      const hasElementChange = mutations.some((m) => {
        if (!m.addedNodes && !m.removedNodes) return false;
        const check = (list) => {
          for (let i = 0; i < list.length; i++) {
            if (list[i].nodeType === 1) return true;
          }
          return false;
        };
        return check(m.addedNodes) || check(m.removedNodes);
      });
      if (!hasElementChange) return;
      clearTimeout(mutationTimer);
      mutationTimer = setTimeout(() => {
        updateGeometry();
        updateThumbPosition();
      }, 100);
    });
    mutationObserver.observe(scrollRoot, { childList: true, subtree: true });
    resizeHandler = updateGeometry;
    window.addEventListener('resize', resizeHandler);
    updateGeometry();
    geometryTimer = setTimeout(updateGeometry, 100);

    return {
      setTotal(total, initialFloor = 1) {
        totalFloors = Math.max(1, Number(total) || 1);
        nav.hidden = totalFloors <= 1;
        paint(initialFloor);
      },
      refresh: updateGeometry,
      destroy() {
        scrollRoot.removeEventListener('scroll', onScroll);
        if (scrollRaf) cancelAnimationFrame(scrollRaf);
        if (resizeHandler) window.removeEventListener('resize', resizeHandler);
        if (mutationObserver) mutationObserver.disconnect();
        clearTimeout(mutationTimer);
        clearTimeout(geometryTimer);
        document.removeEventListener('pointermove', onPointerMove);
        document.removeEventListener('pointerup', onPointerUp);
        document.removeEventListener('pointercancel', onPointerUp);
      },
    };
  }

  const SKELETON_HTML = `
    <div class="ldp-sk-head">
      <div class="ldp-sk ldp-sk-avatar"></div>
      <div class="ldp-sk ldp-sk-line ldp-sk-w40"></div>
    </div>
    <div class="ldp-sk-para">
      <div class="ldp-sk ldp-sk-line ldp-sk-w100"></div>
      <div class="ldp-sk ldp-sk-line ldp-sk-w92"></div>
      <div class="ldp-sk ldp-sk-line ldp-sk-w80"></div>
      <div class="ldp-sk ldp-sk-line ldp-sk-w60"></div>
    </div>
    <div class="ldp-sk-divider"></div>
    <div class="ldp-sk ldp-sk-section"></div>
    <div class="ldp-sk-comment">
      <div class="ldp-sk ldp-sk-avatar"></div>
      <div class="ldp-sk-cbody ldp-sk-para">
        <div class="ldp-sk ldp-sk-line ldp-sk-w30"></div>
        <div class="ldp-sk ldp-sk-line ldp-sk-w90"></div>
        <div class="ldp-sk ldp-sk-line ldp-sk-w70"></div>
      </div>
    </div>
    <div class="ldp-sk-comment is-nested">
      <div class="ldp-sk ldp-sk-avatar"></div>
      <div class="ldp-sk-cbody ldp-sk-para">
        <div class="ldp-sk ldp-sk-line ldp-sk-w20"></div>
        <div class="ldp-sk ldp-sk-line ldp-sk-w80"></div>
        <div class="ldp-sk ldp-sk-line ldp-sk-w50"></div>
      </div>
    </div>
    <div class="ldp-sk-comment">
      <div class="ldp-sk ldp-sk-avatar"></div>
      <div class="ldp-sk-cbody ldp-sk-para">
        <div class="ldp-sk ldp-sk-line ldp-sk-w30"></div>
        <div class="ldp-sk ldp-sk-line ldp-sk-w100"></div>
        <div class="ldp-sk ldp-sk-line ldp-sk-w92"></div>
        <div class="ldp-sk ldp-sk-line ldp-sk-w60"></div>
      </div>
    </div>
    <div class="ldp-sk-comment">
      <div class="ldp-sk ldp-sk-avatar"></div>
      <div class="ldp-sk-cbody ldp-sk-para">
        <div class="ldp-sk ldp-sk-line ldp-sk-w20"></div>
        <div class="ldp-sk ldp-sk-line ldp-sk-w90"></div>
        <div class="ldp-sk ldp-sk-line ldp-sk-w50"></div>
      </div>
    </div>`;

  /* ============ 14. 弹窗主体 ============ */
  let CURRENT_OVERLAY = null;
  // 刷新过盾后自动弹回原帖：待恢复话题（sessionStorage，2 分钟有效）
  const PENDING_TOPIC_KEY = 'ldp_pending_topic';
  const PENDING_TOPIC_TTL = 120000;

  /**
   * openModal(topicId, targetPostNumber)
   *
   * targetPostNumber 来源：
   *   - null / undefined → 场景 A（首次打开，从头加载）
   *   - 0                → 场景 B（已读过，跳到第一条未读）
   *   - N > 0            → 场景 C（通知直达，跳到第 N 楼）
   *
   * 优化策略：两阶段并行加载
   *   阶段 1：请求 topic.json → 立即渲染 1 楼 → 移除骨架屏
   *   阶段 2：解析 stream → 计算窗口 → 加载评论（后台进行）
   */
  async function openModal(topicId, targetPostNumber, navCtx = null) {
    const replacing = !!CURRENT_OVERLAY;
    if (CURRENT_OVERLAY) {
      if (typeof CURRENT_OVERLAY.ldpClose === 'function') CURRENT_OVERLAY.ldpClose({ immediate: true });
      else CURRENT_OVERLAY.remove();
      CURRENT_OVERLAY = null;
    }

    const abortController = new AbortController();
    const observers = [];
    const overlay = document.createElement('div');
    overlay.className = 'ldp-overlay';
    overlay.innerHTML = `
      <div class="ldp-modal">
        <div class="ldp-aurora" aria-hidden="true"></div>
        <div class="ldp-header">
          <div style="flex:1">
            <h2 class="ldp-title"><span class="ldp-sk ldp-sk-title"></span></h2>
            <div class="ldp-meta"><span class="ldp-sk ldp-sk-meta"></span></div>
          </div>
          <div class="ldp-head-btns">
            ${navCtx && navCtx.list && navCtx.list.length > 1 ? `
            <div class="ldp-nav-group">
              <button type="button" class="ldp-nav-btn ldp-nav-prev" title="上一篇 (←)">
                <svg viewBox="0 0 24 24"><polyline points="15 18 9 12 15 6"/></svg>
              </button>
              <button type="button" class="ldp-nav-btn ldp-nav-next" title="下一篇 (→)">
                <svg viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg>
              </button>
            </div>
            <span class="ldp-head-sep" aria-hidden="true"></span>` : ''}
            <button type="button" class="ldp-close" title="关闭">
              <svg viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </div>
        </div>
        <div class="ldp-body">
          <div class="ldp-topic"></div>
          <div class="ldp-comments-header">评论<span class="ldp-comments-count"></span></div>
          <div class="ldp-load-up-tip"><span class="ldp-tip-icon">⌛</span>正在向上加载…</div>
          <div class="ldp-up-sentinel"></div>
          <div class="ldp-comments"><div class="ldp-comments-empty">暂无评论</div></div>
          <div class="ldp-loading-tip"><span class="ldp-tip-icon">⌛</span>正在加载评论…</div>
          <div class="ldp-down-sentinel"></div>
          <div class="ldp-load-down-tip"><span class="ldp-tip-icon">⌛</span>正在向下加载…</div>
          <div class="ldp-loadmask">${SKELETON_HTML}</div>
        </div>
        <div class="ldp-footer" hidden>
          <button class="ldp-fbtn ldp-f-like" disabled title="点赞">
            <svg viewBox="0 0 24 24">${ICONS.like}</svg>
            <span class="ldp-f-like-count">0</span>
          </button>
          <button class="ldp-fbtn ldp-f-reply" title="回复帖子">
            <svg viewBox="0 0 24 24">${ICONS.reply}</svg>
            <span class="ldp-f-reply-count">0</span>
          </button>
          <button class="ldp-fbtn ldp-f-boost" title="给楼主发送Boost">
            <svg viewBox="0 0 24 24">${ICONS.boost}</svg>
          </button>
          <button class="ldp-fbtn ldp-f-bookmark" title="加入书签">
            <svg viewBox="0 0 24 24">${ICONS.bookmark}</svg>
          </button>
          <a class="ldp-fbtn ldp-f-open" href="#" target="_blank" rel="noopener" title="打开原贴">
            <svg viewBox="0 0 24 24">${ICONS.newTab}</svg>
          </a>
          <button class="ldp-fbtn ldp-f-aisummary" title="AI 总结本帖">
            <svg viewBox="0 0 24 24">${ICONS.sparkles}</svg>
            <span>AI总结</span>
          </button>
        </div>
        <div class="ldp-slider" hidden>
          <div class="ldp-slider-track"></div>
          <div class="ldp-slider-thumb" title="拖动跳转楼层">1</div>
          <div class="ldp-slider-tip">#1</div>
        </div>
        <button type="button" class="ldp-ai-toast" hidden>
          <span class="ldp-ai-toast-dot"></span>
          <span class="ldp-ai-toast-text">AI 总结已完成 · 点击查看</span>
          <span class="ldp-ai-toast-arrow">→</span>
        </button>
        <div class="ldp-ai-overlay" hidden>
          <div class="ldp-ai-header">
            <span class="ldp-ai-title">AI 总结</span>
            <div class="ldp-ai-head-btns">
              <button class="ldp-ai-settings-btn" title="AI 设置">⚙ 设置</button>
              <button class="ldp-ai-close" title="关闭">×</button>
            </div>
          </div>
          <div class="ldp-ai-content"><div class="ldp-ai-summary-body"></div><div class="ldp-ai-qa-list" hidden></div></div>
          <div class="ldp-ai-qa-bar" aria-hidden="true">
            <div class="ldp-ai-qa-bar-clip">
              <div class="ldp-ai-qa-bar-inner">
                <input type="text" class="ldp-ai-qa-input" placeholder="基于本帖继续追问，如：评论区推荐了哪些替代方案？" maxlength="500" autocomplete="off">
                <button type="button" class="ldp-ai-qa-send" title="发送追问 (Enter)">发送</button>
              </div>
            </div>
          </div>
          <div class="ldp-ai-footer">
            <span class="ldp-ai-prompt-label">总结风格：</span>
            <select class="ldp-ai-prompt-select"></select>
            <button type="button" class="ldp-ai-qa-toggle" title="基于本帖继续追问" hidden>
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
              <span>追问</span>
            </button>
            <button class="ldp-ai-retry" title="重新总结">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="1 4 1 10 7 10"/><path d="M3.5 17.6A9 9 0 1 0 2 11"/></svg>
              <span>重新总结</span>
            </button>
            <button class="ldp-ai-copy" title="复制总结">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
              <span>复制</span>
            </button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    if (replacing || reduceMotion) {
      overlay.classList.add('is-open');
    } else {
      void overlay.offsetWidth;
      overlay.classList.add('is-open');
    }
    CURRENT_OVERLAY = overlay;
    document.body.classList.add('ldp-open');
    const isStale = () => abortController.signal.aborted || CURRENT_OVERLAY !== overlay;
    let cfAutoRetryCleanup = null;   // 切回本页自动重试监听清理句柄

    const modal = overlay.querySelector('.ldp-modal');
    const body = overlay.querySelector('.ldp-body');
    const topicEl = overlay.querySelector('.ldp-topic');
    const commentsEl = overlay.querySelector('.ldp-comments');
    const countEl = overlay.querySelector('.ldp-comments-count');
    const emptyEl = overlay.querySelector('.ldp-comments-empty');
    const upSentinel = overlay.querySelector('.ldp-up-sentinel');
    const downSentinel = overlay.querySelector('.ldp-down-sentinel');
    const maskEl = overlay.querySelector('.ldp-loadmask');
    const auroraEl = overlay.querySelector('.ldp-aurora');
    let loadingHidden = false;
    const hideLoadingUI = (immediate = false) => {
      if (loadingHidden) return;
      loadingHidden = true;
      if (immediate || reduceMotion) {
        if (auroraEl) auroraEl.remove();
        if (maskEl) maskEl.remove();
        return;
      }
      if (auroraEl) auroraEl.classList.add('hide');
      if (maskEl) maskEl.classList.add('hide');
      setTimeout(() => {
        if (auroraEl) auroraEl.remove();
        if (maskEl) maskEl.remove();
      }, 260);
    };

    /**
     * 统一错误渲染：按错误类型给出「居中极简引导页」（Cloudflare 过盾 / 权限不足 / 普通失败）
     * 同时清理顶栏骨架、更新标题状态文案，避免用户丢失当前帖子上下文。
     */
    function renderModalError(err) {
      hideLoadingUI(true);
      const titleEl = overlay.querySelector('.ldp-title');
      const metaEl = overlay.querySelector('.ldp-meta');
      if (metaEl) metaEl.textContent = `话题 #${topicId}`;
      const topicUrl = targetPostNumber > 0
        ? `${BASE}/t/${topicId}/${targetPostNumber}`
        : `${BASE}/t/${topicId}`;
      const isCf = !!(err && err.isCfChallenge);
      const isDenied = !!(err && err.isPermissionDenied);
      if (titleEl) {
        titleEl.textContent = isCf ? '安全验证已过期'
          : (isDenied ? '无权访问此话题' : '加载失败');
      }
      if (loadingTip) loadingTip.classList.remove('show');
      loadUpTip.classList.remove('show');
      loadDownTip.classList.remove('show');

      if (isCf) {
        const shieldSvg = '<svg viewBox="0 0 24 24"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>';
        body.innerHTML = `<div class="ldp-err-view">
          <span class="ldp-err-icon">${shieldSvg}</span>
          <h3 class="ldp-err-title">安全验证已过期</h3>
          <p class="ldp-err-desc">Cloudflare 访问凭证已失效，完成验证后切回本页将自动继续加载</p>
          <div class="ldp-err-actions">
            <button type="button" class="ldp-err-btn ldp-err-btn-primary" data-err-act="verify">新标签页验证</button>
            <button type="button" class="ldp-err-btn ldp-err-btn-secondary" data-err-act="reload">刷新并回到本帖</button>
            <button type="button" class="ldp-err-btn ldp-err-btn-ghost" data-err-act="retry">重试</button>
          </div>
        </div>`;
        const descEl = body.querySelector('.ldp-err-desc');
        const registerAutoRetry = () => {
          if (cfAutoRetryCleanup) return;   // 只注册一次
          let cleanup;
          const onBack = () => {
            if (document.hidden) return;
            if (!overlay.isConnected || CURRENT_OVERLAY !== overlay) { cleanup(); return; }
            cleanup();
            setTimeout(() => { openModal(topicId, targetPostNumber, navCtx); }, 250);
          };
          cleanup = () => {
            document.removeEventListener('visibilitychange', onBack);
            window.removeEventListener('focus', onBack);
            cfAutoRetryCleanup = null;
          };
          cfAutoRetryCleanup = cleanup;
          document.addEventListener('visibilitychange', onBack);
          window.addEventListener('focus', onBack);
        };
        const verifyBtn = body.querySelector('[data-err-act="verify"]');
        if (verifyBtn) verifyBtn.addEventListener('click', () => {
          try { window.open(topicUrl, '_blank', 'noopener'); } catch (e) { }
          if (descEl) descEl.textContent = '已在新标签页打开，完成验证后切回本页将自动重试…';
          registerAutoRetry();
        });
        const reloadBtn = body.querySelector('[data-err-act="reload"]');
        if (reloadBtn) reloadBtn.addEventListener('click', () => {
          try {
            sessionStorage.setItem(PENDING_TOPIC_KEY, JSON.stringify({
              topicId, targetPostNumber: targetPostNumber || 0, ts: Date.now(),
            }));
          } catch (e) { }
          location.reload();
        });
        const retryBtn = body.querySelector('[data-err-act="retry"]');
        if (retryBtn) retryBtn.addEventListener('click', () => {
          openModal(topicId, targetPostNumber, navCtx);
        });
        return;
      }

      if (isDenied) {
        const lockSvg = '<svg viewBox="0 0 24 24"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
        body.innerHTML = `<div class="ldp-err-view">
          <span class="ldp-err-icon is-muted">${lockSvg}</span>
          <h3 class="ldp-err-title">无权访问此话题</h3>
          <p class="ldp-err-desc">${esc(err.discourseMessage || '该话题可能需要更高信任等级或仅限特定成员访问')}</p>
          <div class="ldp-err-actions">
            <a class="ldp-err-btn ldp-err-btn-primary" href="${escAttr(topicUrl)}" target="_blank" rel="noopener noreferrer">新标签页查看原帖</a>
            <button type="button" class="ldp-err-btn ldp-err-btn-ghost" data-err-act="retry">重试</button>
          </div>
        </div>`;
        const retryBtn = body.querySelector('[data-err-act="retry"]');
        if (retryBtn) retryBtn.addEventListener('click', () => {
          openModal(topicId, targetPostNumber, navCtx);
        });
        return;
      }

      const dangerSvg = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="13"/><line x1="12" y1="16.5" x2="12" y2="16.6"/></svg>';
      body.innerHTML = `<div class="ldp-err-view">
        <span class="ldp-err-icon is-danger">${dangerSvg}</span>
        <h3 class="ldp-err-title">加载失败</h3>
        <p class="ldp-err-desc">${esc(err && err.message ? err.message : '网络请求异常')}</p>
        <div class="ldp-err-actions">
          <button type="button" class="ldp-err-btn ldp-err-btn-primary" data-err-act="retry">重试</button>
          <a class="ldp-err-btn ldp-err-btn-secondary" href="${escAttr(topicUrl)}" target="_blank" rel="noopener noreferrer">新标签页打开原帖</a>
        </div>
      </div>`;
      const retryBtn = body.querySelector('[data-err-act="retry"]');
      if (retryBtn) retryBtn.addEventListener('click', () => {
        openModal(topicId, targetPostNumber, navCtx);
      });
    }
    const loadingTip = overlay.querySelector('.ldp-loading-tip');
    const loadUpTip = overlay.querySelector('.ldp-load-up-tip');
    const loadDownTip = overlay.querySelector('.ldp-load-down-tip');
    const footerEl = overlay.querySelector('.ldp-footer');
    const fLikeBtn = overlay.querySelector('.ldp-f-like');
    const fLikeCountEl = overlay.querySelector('.ldp-f-like-count');
    const fReplyBtn = overlay.querySelector('.ldp-f-reply');
    const fReplyCountEl = overlay.querySelector('.ldp-f-reply-count');
    const fBoostBtn = overlay.querySelector('.ldp-f-boost');
    const fBookmarkBtn = overlay.querySelector('.ldp-f-bookmark');
    const fOpenLink = overlay.querySelector('.ldp-f-open');
    const floorNavigator = createFloorNavigator(overlay.querySelector('.ldp-slider'), body, topicId);

    const tracker = createReadTracker(topicId, body);
    const ctx = {
      topicId, op: null, topicEl, commentsEl, countEl, emptyEl,
      scrollRoot: body,
      nodeMap: new Map(),
      postMap: new Map(),
      abortSignal: abortController.signal,
      tracker,
      totalComments: 0,
      footerReplyCountEl: fReplyCountEl,
      // 供 AI 总结全量抓取帖子（主贴 + 全部评论）
      fetchAllTopicPosts: (onProgress) => fetchAllTopicPosts(topicId, onProgress, abortController.signal),
    };

    // ---- 上一篇 / 下一篇 导航（仅列表 / 搜索入口传入 navCtx 时启用） ----
    const navPrevBtn = overlay.querySelector('.ldp-nav-prev');
    const navNextBtn = overlay.querySelector('.ldp-nav-next');
    const navList = navCtx && Array.isArray(navCtx.list) ? navCtx.list : null;
    const navIndex = navList && typeof navCtx.index === 'number' ? navCtx.index : -1;
    const navigateTopic = (delta) => {
      if (!navList || navIndex < 0) return;
      const nextIdx = navIndex + delta;
      if (nextIdx < 0 || nextIdx >= navList.length) return;
      openModal(navList[nextIdx].topicId, 0, { list: navList, index: nextIdx });
    };
    if (navList && navList.length > 1 && navIndex >= 0) {
      const prevItem = navIndex > 0 ? navList[navIndex - 1] : null;
      const nextItem = navIndex < navList.length - 1 ? navList[navIndex + 1] : null;
      if (navPrevBtn) {
        navPrevBtn.disabled = navIndex <= 0;
        navPrevBtn.title = prevItem
          ? '上一篇 (←)：' + (prevItem.title || ('话题 #' + prevItem.topicId))
          : '已是第一篇';
        navPrevBtn.addEventListener('click', () => navigateTopic(-1));
      }
      if (navNextBtn) {
        navNextBtn.disabled = navIndex >= navList.length - 1;
        navNextBtn.title = nextItem
          ? '下一篇 (→)：' + (nextItem.title || ('话题 #' + nextItem.topicId))
          : '已是最后一篇';
        navNextBtn.addEventListener('click', () => navigateTopic(1));
      }
    }

    let closed = false;
    const close = (options) => {
      if (closed) return;
      closed = true;
      // 清理「切回本页自动重试」的全局监听，避免关窗 / 切换上下篇后残留
      if (cfAutoRetryCleanup) { cfAutoRetryCleanup(); cfAutoRetryCleanup = null; }
      closeUserCard();
      abortController.abort(); // 取消所有进行中的请求
      observers.forEach((io) => { try { io.disconnect(); } catch (e) { } });
      observers.length = 0;
      // 关闭阅读弹窗时同步清理灯箱
      document.querySelectorAll('.ldp-lightbox').forEach((lb) => {
        if (typeof lb.ldpClose === 'function') lb.ldpClose();
        else lb.remove();
      });
      tracker.stop();
      floorNavigator.destroy();
      if (overlay.ldpAiCleanup) overlay.ldpAiCleanup();
      if (CURRENT_OVERLAY === overlay) CURRENT_OVERLAY = null;
      document.removeEventListener('keydown', onKeydown, true);
      window.removeEventListener('resize', onResize);
      if ((options && options.immediate) || reduceMotion) {
        overlay.remove();
        if (!document.querySelector('.ldp-overlay:not(.is-closing)')) {
          document.body.classList.remove('ldp-open');
        }
      } else {
        overlay.classList.remove('is-open');
        overlay.classList.add('is-closing');
        if (!document.querySelector('.ldp-overlay:not(.is-closing)')) {
          document.body.classList.remove('ldp-open');
        }
        setTimeout(() => { overlay.remove(); }, 140);
      }
    };
    function onKeydown(e) {
      // 左右方向键：上一篇 / 下一篇（仅在合法的列表导航上下文且无干扰时生效）
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        if (!navList || navIndex < 0) return;
        if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
        if (e.isComposing) return;
        const t = e.target;
        if (t && t.closest && (t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]') || t.isContentEditable)) return;
        if (document.querySelector('.ldp-lightbox, .ldp-ai-set-overlay')) return;
        if (isUserCardOpen()) return;
        const aiPanelEl = overlay.querySelector('.ldp-ai-overlay');
        if (aiPanelEl && !aiPanelEl.hidden) return;
        e.preventDefault();
        navigateTopic(e.key === 'ArrowLeft' ? -1 : 1);
        return;
      }
      if (e.key !== 'Escape') return;
      if (document.querySelector('.ldp-lightbox, .ldp-ai-set-overlay')) return;
      if (isUserCardOpen()) {
        e.preventDefault();
        e.stopPropagation();
        closeUserCard();
        return;
      }
      if (ucLastTriggerEl) cleanupUserCardProxy();
      const aiPanel = overlay.querySelector('.ldp-ai-overlay');
      if (aiPanel && !aiPanel.hidden) {
        e.preventDefault();
        e.stopPropagation();
        if (typeof overlay.ldpAiHidePanel === 'function') overlay.ldpAiHidePanel(); else aiPanel.hidden = true;
        return;
      }
      close();
    }
    overlay.querySelector('.ldp-close').addEventListener('click', () => close());
    overlay.addEventListener('click', (e) => {
      if (e.target !== overlay) return;
      const wasOpen = ucCardOpenAtPointerDown;
      ucCardOpenAtPointerDown = false;
      if (wasOpen) {
        closeUserCard();
        return;
      }
      close();
    });
    function onResize() {
      if (isUserCardOpen()) closeUserCard();
    }
    window.addEventListener('resize', onResize, { passive: true });
    body.addEventListener('scroll', () => {
      if (isUserCardOpen()) closeUserCard();
    }, { passive: true });
    document.addEventListener('keydown', onKeydown, true);
    overlay.ldpClose = close;

    // 初始化 AI 总结功能
    if (window.__LDP_AI__ && window.__LDP_AI__.initAISummary) {
      window.__LDP_AI__.initAISummary(overlay, ctx);
    }

    /* ---- 底部"已加载全部评论"提示 ---- */
    function showBottomTip() {
      if (!body.querySelector('.ldp-bottom-tip')) {
        const tip = document.createElement('div');
        tip.className = 'ldp-bottom-tip';
        tip.textContent = '已加载全部评论';
        body.insertBefore(tip, downSentinel.nextSibling);
      }
    }

    /* ---- 主初始化流程（嵌套树 API 加载） ---- */
    let topicData = null;

    try {
      // ====== 阶段 1：加载嵌套树数据 ======
      const mePromise = ensureMe().catch(() => {});

      // 处理跳转到指定楼层的情况（包含通知跳转和已读跳未读）
      let resolvedTarget = targetPostNumber;
      let cachedTopicDetail = null;  // 缓存"已读跳未读"阶段拉到的话题详情，供后面复用，避免重复请求

      // 如果是"已读跳未读"场景（targetPostNumber === 0），需要先获取已读进度
      if (targetPostNumber === 0) {
        // 先获取话题元数据以确定已读进度
        try {
          const metaRes = await fetch(`${BASE}/t/${topicId}.json?track_visit=true&forceLoad=true`, {
            method: 'GET',
            credentials: 'include',
            cache: 'no-store',
            headers: {
              'Accept': 'application/json, text/javascript, */*; q=0.01',
              'X-Requested-With': 'XMLHttpRequest',
              'Discourse-Present': 'true',
              'Discourse-Track-View': 'true',
              'Discourse-Track-View-Topic-Id': String(topicId),
            },
            signal: abortController.signal,
          });
          if (isStale()) return;
          if (metaRes.ok) {
            const metaData = await metaRes.json();
            cachedTopicDetail = metaData;
            const lastRead = metaData.last_read_post_number || 0;
            const highest = metaData.highest_post_number || 1;
            // 如果有未读评论，跳转到第一条未读
            if (lastRead > 0 && lastRead < highest) {
              resolvedTarget = lastRead + 1;
            }
          }
        } catch (e) {
          if (e && e.name === 'AbortError') return;
          // 获取已读进度失败，忽略并从头加载
        }
      }

      // 如果需要跳转到指定楼层（通知跳转或已读跳未读）
      if (resolvedTarget && resolvedTarget > 1) {
        // 使用扁平流 API 精确定位
        try {
          const anchorUrl = `${BASE}/t/${topicId}.json?post_number=${resolvedTarget}`;
          const anchorRes = await fetch(anchorUrl, {
            method: 'GET',
            credentials: 'include',
            cache: 'no-store',
            headers: {
              'Accept': 'application/json',
              'X-Requested-With': 'XMLHttpRequest',
            },
            signal: abortController.signal,
          });
          if (isStale()) return;
          if (!anchorRes.ok) throw new Error('HTTP ' + anchorRes.status);
          const anchorData = await anchorRes.json();
          if (isStale()) return;

          const requestedTarget = resolvedTarget;
          resolvedTarget = resolveTargetPostNumber(
              resolvedTarget,
              anchorData.post_stream?.posts || []
          );
          if (resolvedTarget !== requestedTarget) {
            console.debug(
                `[LinuxDo 增强阅读] 目标楼层 #${requestedTarget} 不可见，`
                + `改为定位 #${resolvedTarget}`
            );
          }

          idToPost.clear();
          anchorData.post_stream.posts.forEach((post) => {
            idToPost.set(post.id, post);
            ctx.postMap.set(post.post_number, post);
          });

          // 提取基本信息
          let opPost = anchorData.post_stream.posts.find(p => p.post_number === 1);
          const opNotInWindow = !opPost;  // 标记楼主是否不在当前窗口

          // 如果窗口中不包含楼主，从话题详情中获取（优先复用前面已拉取的缓存，避免重复请求）
          if (opNotInWindow) {
            if (cachedTopicDetail) {
              opPost = cachedTopicDetail.post_stream.posts.find(p => p.post_number === 1);
            } else {
              try {
                const topicDetailRes = await fetch(`${BASE}/t/${topicId}.json?track_visit=true&forceLoad=true`, {
                  method: 'GET',
                  credentials: 'include',
                  cache: 'no-store',
                  headers: { 'Accept': 'application/json' },
                  signal: abortController.signal,
                });

                if (topicDetailRes.ok) {
                  const topicDetail = await topicDetailRes.json();
                  if (isStale()) return;
                  cachedTopicDetail = topicDetail;
                  opPost = topicDetail.post_stream.posts.find(p => p.post_number === 1);
                }
              } catch (e) {
                if (e && e.name === 'AbortError') return;
                console.error('加载楼主帖子失败:', e);
              }
            }
          }

          // 如果仍然没有楼主数据，使用占位符
          if (!opPost) {
            const opUsername = (anchorData.details && anchorData.details.created_by && anchorData.details.created_by.username) || '未知';
            opPost = {
              id: anchorData.post_stream.stream ? anchorData.post_stream.stream[0] : 0,
              post_number: 1,
              username: opUsername,
              name: opUsername,
              cooked: '<p style="opacity: 0.5;">楼主帖子加载失败</p>',
              created_at: anchorData.created_at || new Date().toISOString(),
              actions_summary: [],
              boosts: [],
              can_boost: false,
            };
          }

          if (isStale()) return;
          ctx.op = opPost.username;
          ctx.totalComments = anchorData.posts_count - 1;
          floorNavigator.setTotal(
              anchorData.highest_post_number || anchorData.posts_count || 1,
              resolvedTarget
          );

          // 更新标题和元数据
          overlay.querySelector('.ldp-title').textContent = anchorData.title;
          overlay.querySelector('.ldp-meta').textContent =
              `${anchorData.posts_count} 帖 · ${anchorData.views || 0} 浏览 · 楼主 @${ctx.op || '?'}`;
          updateCommentsHeader(ctx);

          // 渲染 1 楼
          const opNode = renderPost(opPost, false, ctx, 0);
          ctx.topicEl.appendChild(opNode);
          ctx.nodeMap.set(1, opNode);
          ctx.postMap.set(1, opPost);
          idToPost.set(opPost.id, opPost);
          ctx.tracker.observe(opNode);

          // 立即移除骨架屏
          hideLoadingUI(false);

          // 绑定底部操作栏
          fOpenLink.href = `${BASE}/t/${topicId}`;
          bindBookmark(fBookmarkBtn, anchorData);
          bindFooterLike(fLikeBtn, fLikeCountEl, opPost);

          const canBoostOp = !!(opPost && opPost.can_boost);
          if (!canBoostOp) { fBoostBtn.disabled = true; fBoostBtn.style.opacity = '0.4'; }
          fBoostBtn.addEventListener('click', () => {
            if (fBoostBtn.disabled) return;
            const opNode = ctx.topicEl.querySelector('.ldp-post');
            if (!opNode) return;
            const wrap = opNode.querySelector(':scope > .ldp-boost-input-wrap');
            if (!wrap) return;
            const opening = !wrap.classList.contains('open');
            wrap.classList.toggle('open', opening);
            if (opening) { wrap.querySelector('.ldp-boost-input').focus(); wrap.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
          });

          fReplyBtn.addEventListener('click', () => {
            const opNode = ctx.topicEl.querySelector('.ldp-post');
            if (!opNode) return;
            const box = ensureReplyBox(opNode);
            box.classList.toggle('open');
            if (box.classList.contains('open')) { box.querySelector('textarea').focus(); box.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
          });
          footerEl.hidden = false;
          floorNavigator.refresh();

          bindActions(modal, ctx);
          tracker.start();

          // 初始化 pending 数组（用于构建楼中楼）
          ctx.pending = [];
          ctx.repliesIO = { observe: () => {}, disconnect: () => {} };  // 兼容占位

          // 保存完整的帖子流（用于双向加载）
          const streamFull = anchorData.post_stream.stream || [];
          const stream = streamFull.filter(id => {
            const cached = anchorData.post_stream.posts.find(p => p.id === id);
            return !(cached && cached.post_number === 1);
          });

          // 初始化双向加载状态
          const postCache = new Map();
          anchorData.post_stream.posts.forEach(p => postCache.set(p.id, p));

          let upCursor = 0;
          let downCursor = stream.length;
          let topReached = false;
          let bottomReached = false;
          let loadingDown = false;
          let loadingUp = false;
          let isAnchoring = true;  // 锚定锁：定位完成前禁止触发加载

          // 计算已加载的楼层范围
          const loadedPostIds = new Set(anchorData.post_stream.posts.map(p => p.id));
          const firstLoadedId = anchorData.post_stream.posts[0]?.id;
          const lastLoadedId = anchorData.post_stream.posts[anchorData.post_stream.posts.length - 1]?.id;

          if (firstLoadedId && streamFull.includes(firstLoadedId)) {
            upCursor = streamFull.indexOf(firstLoadedId);
            topReached = upCursor === 0;
          }
          if (lastLoadedId && streamFull.includes(lastLoadedId)) {
            downCursor = streamFull.indexOf(lastLoadedId) + 1;
            bottomReached = downCursor >= streamFull.length;
          }

          // 渲染目标楼层周围的帖子（使用 attachPost 构建楼中楼关系）
          loadingTip.classList.add('show');
          anchorData.post_stream.posts.forEach(post => {
            if (post.post_number === 1) return;  // 已渲染
            attachPost(post, ctx);
          });
          reflowPending(ctx);
          loadingTip.classList.remove('show');

          // 展开完整祖先链，等待滚动稳定后再高亮目标；失败时函数内部降级为扁平定位。
          await locatePost(resolvedTarget, ctx);
          if (isStale()) return;

          // ====== 添加双向加载逻辑 ======
          async function fetchPosts(postIds) {
            if (!postIds || !postIds.length) return [];
            const qs = postIds.map(id => `post_ids[]=${id}`).join('&');
            const res = await fetchJSON(`${BASE}/t/${topicId}/posts.json?${qs}`, abortController.signal);
            return res.post_stream.posts || [];
          }

          async function loadDown() {
            if (isAnchoring || loadingDown || bottomReached || downCursor >= streamFull.length) return;
            loadingDown = true;
            loadDownTip.classList.add('show');
            try {
              const batch = streamFull.slice(downCursor, Math.min(downCursor + PAGE_SIZE, streamFull.length));
              if (batch.length === 0) {
                bottomReached = true;
                showBottomTip();
                return;
              }

              const posts = await fetchPosts(batch);
              if (isStale()) return;
              posts.forEach(p => {
                if (p.post_number === 1 || loadedPostIds.has(p.id)) return;
                loadedPostIds.add(p.id);
                attachPost(p, ctx);
              });
              reflowPending(ctx);

              downCursor += batch.length;
              bottomReached = downCursor >= streamFull.length;

              if (bottomReached) showBottomTip();
            } catch (e) {
              if (e && e.name === 'AbortError') return;
              console.error('向下加载失败:', e);
            } finally {
              loadingDown = false;
              loadDownTip.classList.remove('show');
            }
          }

          async function loadUp() {
            if (isAnchoring || loadingUp || topReached || upCursor <= 0) return;
            loadingUp = true;
            loadUpTip.classList.add('show');
            try {
              const oldScrollHeight = body.scrollHeight;
              const oldScrollTop = body.scrollTop;

              const start = Math.max(0, upCursor - PAGE_SIZE);
              const batch = streamFull.slice(start, upCursor);
              if (batch.length === 0) {
                topReached = true;
                if (!body.querySelector('.ldp-top-tip')) {
                  const tip = document.createElement('div');
                  tip.className = 'ldp-top-tip';
                  tip.textContent = '已是最早的评论';
                  commentsEl.before(tip);
                }
                return;
              }

              const posts = await fetchPosts(batch);
              if (isStale()) return;

              // 按 stream 顺序处理帖子（不要反转）
              // streamFull 中的顺序：[id1, id2, id3...] 对应楼层号顺序
              // fetchPosts 返回的帖子顺序可能与请求顺序不同，需要按 stream 顺序重新排序
              const postIdToPost = new Map(posts.map(p => [p.id, p]));
              const orderedPosts = batch
                  .map(id => postIdToPost.get(id))
                  .filter(Boolean);

              const fragment = document.createDocumentFragment();
              const tempCtx = Object.assign({}, ctx, {
                commentsEl: fragment,
                nodeMap: ctx.nodeMap,
                topicEl: ctx.topicEl,
              });

              orderedPosts.forEach(p => {
                if (p.post_number === 1 || loadedPostIds.has(p.id)) return;
                loadedPostIds.add(p.id);
                attachPost(p, tempCtx);
              });
              reflowPending(tempCtx);
              ctx.pending = tempCtx.pending;

              commentsEl.prepend(fragment);

              // 高度补偿（同步执行，避免先跳动 1 帧再回补）
              const newScrollHeight = body.scrollHeight;
              body.scrollTop = oldScrollTop + (newScrollHeight - oldScrollHeight);

              upCursor = start;
              topReached = upCursor === 0;

              if (topReached && !body.querySelector('.ldp-top-tip')) {
                const tip = document.createElement('div');
                tip.className = 'ldp-top-tip';
                tip.textContent = '已是最早的评论';
                commentsEl.before(tip);
              }
            } catch (e) {
              if (e && e.name === 'AbortError') return;
              console.error('向上加载失败:', e);
            } finally {
              loadingUp = false;
              loadUpTip.classList.remove('show');
            }
          }

          // 监听滚动事件
          if (!bottomReached) {
            const sentinelDownIO = new IntersectionObserver(
                (entries) => { if (entries.some(en => en.isIntersecting) && !isAnchoring) loadDown(); },
                { root: body, rootMargin: '300px' }
            );
            sentinelDownIO.observe(downSentinel);
            observers.push(sentinelDownIO);
          }

          if (!topReached) {
            const sentinelUpIO = new IntersectionObserver(
                (entries) => { if (entries.some(en => en.isIntersecting) && !isAnchoring) loadUp(); },
                { root: body, rootMargin: '600px' }
            );
            sentinelUpIO.observe(upSentinel);
            observers.push(sentinelUpIO);
          }

          body.addEventListener('scroll', () => {
            if (isAnchoring) return;
            const { scrollTop, scrollHeight, clientHeight } = body;
            if (scrollHeight - scrollTop - clientHeight < 400) loadDown();
            if (scrollTop < 800) loadUp();
          }, { passive: true });

          // locatePost 已等待滚动真正停止，可以安全开放双向加载。
          isAnchoring = false;

          if (bottomReached) showBottomTip();

        } catch (e) {
          if (e && e.name === 'AbortError') return;
          renderModalError(e);
        }

        await mePromise;
        return;  // 跳转场景直接返回，不加载完整嵌套树
      }

      // 正常浏览：加载嵌套树 API
      const nestedResponse = await fetchNestedTree(topicId, 0, abortController.signal);
      if (isStale()) return;

      // 检查服务器返回的是嵌套树还是扁平流（私有话题等）
      if (nestedResponse.roots && nestedResponse.roots.length >= 0) {
        // 成功获取嵌套树数据
        const opPost = nestedResponse.op_post;
        let roots = nestedResponse.roots;
        const topicMeta = nestedResponse.topic;
        nestedHasMoreRoots = nestedResponse.has_more_roots || false;
        nestedRootsPage = nestedResponse.page || 0;
        nestedTreeRoots = roots;

        if (!opPost) {
          throw new Error('服务器返回数据缺少 OP 帖子');
        }

        // 建立混合索引
        idToPost.clear();
        idToPost.set(opPost.id, opPost);
        indexTree(roots);
        ctx.postMap.clear();
        ctx.postMap.set(1, opPost);
        indexPostsByNumber(roots, ctx);

        // 构造 topicData 对象（兼容后续逻辑）
        topicData = {
          id: topicMeta?.id || topicId,
          title: topicMeta?.title || '',
          posts_count: topicMeta?.posts_count || 1,
          views: 0,
          bookmarked: !!(topicMeta?.bookmarked ?? cachedTopicDetail?.bookmarked ?? opPost?.bookmarked),
          bookmark_id: topicMeta?.bookmark_id ?? cachedTopicDetail?.bookmark_id ?? opPost?.bookmark_id ?? null,
          post_stream: {
            posts: [opPost, ...roots],
            stream: []
          },
          details: {
            created_by: { username: opPost.username }
          }
        };

        ctx.op = opPost.username;
        ctx.totalComments = (topicMeta?.posts_count || 1) - 1;  // 总评论数 = 总帖子数 - 楼主
        floorNavigator.setTotal(
            topicMeta?.highest_post_number || topicMeta?.posts_count || 1,
            1
        );

        // 更新标题和元数据
        overlay.querySelector('.ldp-title').textContent = topicMeta?.title || `话题 #${topicId}`;
        overlay.querySelector('.ldp-meta').textContent =
            `${topicMeta?.posts_count || 1} 帖 · 楼主 @${ctx.op || '?'}`;
        updateCommentsHeader(ctx);

        // 渲染 1 楼
        const opNode = renderPost(opPost, false, ctx, 0);
        ctx.topicEl.appendChild(opNode);
        ctx.nodeMap.set(1, opNode);
        ctx.tracker.observe(opNode);

        // 立即移除骨架屏
        hideLoadingUI(false);

        // 绑定底部操作栏
        fOpenLink.href = `${BASE}/t/${topicId}`;
        bindBookmark(fBookmarkBtn, topicData);
        bindFooterLike(fLikeBtn, fLikeCountEl, opPost);

        const canBoostOp = !!(opPost && opPost.can_boost);
        if (!canBoostOp) { fBoostBtn.disabled = true; fBoostBtn.style.opacity = '0.4'; }
        fBoostBtn.addEventListener('click', () => {
          if (fBoostBtn.disabled) return;
          const opNode = ctx.topicEl.querySelector('.ldp-post');
          if (!opNode) return;
          const wrap = opNode.querySelector(':scope > .ldp-boost-input-wrap');
          if (!wrap) return;
          const opening = !wrap.classList.contains('open');
          wrap.classList.toggle('open', opening);
          if (opening) { wrap.querySelector('.ldp-boost-input').focus(); wrap.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
        });

        fReplyBtn.addEventListener('click', () => {
          const opNode = ctx.topicEl.querySelector('.ldp-post');
          if (!opNode) return;
          const box = ensureReplyBox(opNode);
          box.classList.toggle('open');
          if (box.classList.contains('open')) { box.querySelector('textarea').focus(); box.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
        });
        footerEl.hidden = false;
        floorNavigator.refresh();

        bindActions(modal, ctx);
        tracker.start();

        // ====== 阶段 2：渲染嵌套树 ======
        loadingTip.classList.add('show');
        try {
          renderNestedTree(roots, commentsEl, ctx, 1);
          loadingTip.classList.remove('show');

          // 如果有更多顶层回复，添加滚动监听器
          if (nestedHasMoreRoots) {
            let isLoadingMore = false;  // 加载锁

            // IntersectionObserver 监听底部哨兵
            const sentinelDownIO = new IntersectionObserver(
                (entries) => {
                  if (entries.some((en) => en.isIntersecting) && !isLoadingMore) {
                    loadMoreRoots();
                  }
                },
                { root: body, rootMargin: '300px' }
            );
            sentinelDownIO.observe(downSentinel);
            observers.push(sentinelDownIO);

            // scroll 事件兜底
            body.addEventListener('scroll', () => {
              if (isLoadingMore) return;
              const { scrollTop, scrollHeight, clientHeight } = body;
              if (scrollHeight - scrollTop - clientHeight < 400) {
                loadMoreRoots();
              }
            }, { passive: true });

            // 加载更多顶层回复
            async function loadMoreRoots() {
              if (!nestedHasMoreRoots || isLoadingMore) return;

              isLoadingMore = true;
              loadDownTip.classList.add('show');
              try {
                const nextPage = nestedRootsPage + 1;
                const response = await fetchNestedTree(topicId, nextPage, abortController.signal);

                if (isStale()) return;
                if (response.roots && response.roots.length > 0) {
                  // 去重：过滤已存在的帖子
                  const existingIds = new Set(nestedTreeRoots.map(r => r.id));
                  const newRoots = response.roots.filter(r => !existingIds.has(r.id));

                  if (newRoots.length > 0) {
                    // 追加新数据到索引
                    indexTree(newRoots);
                    indexPostsByNumber(newRoots, ctx);

                    // 追加到内存树
                    nestedTreeRoots = nestedTreeRoots.concat(newRoots);

                    // 渲染新数据
                    renderNestedTree(newRoots, commentsEl, ctx, 1);
                  }

                  // 更新状态
                  nestedHasMoreRoots = response.has_more_roots || false;
                  nestedRootsPage = response.page || nextPage;

                  if (!nestedHasMoreRoots) {
                    showBottomTip();
                  }
                } else {
                  // 没有新数据，停止加载
                  nestedHasMoreRoots = false;
                  showBottomTip();
                }
              } catch (e) {
                if (e && e.name === 'AbortError') return;
                console.error('加载更多评论失败:', e);
              } finally {
                isLoadingMore = false;
                loadDownTip.classList.remove('show');
              }
            }
          } else {
            showBottomTip();
          }
        } catch (err) {
          loadingTip.classList.remove('show');
          alert('渲染评论失败：' + err.message);
        }

      } else if (nestedResponse.flat_topic) {
        // 服务器返回扁平流（私有话题等）：移除骨架屏并给出原帖直达入口
        hideLoadingUI(true);
        body.innerHTML = `<div class="ldp-error">此话题暂不支持树形阅读视图，<a href="${escAttr(`${BASE}/t/${topicId}`)}" target="_blank" rel="noopener noreferrer" style="color:inherit;text-decoration:underline;">点击在新标签页打开原帖</a></div>`;
        return;
      } else {
        throw new Error('服务器返回数据格式异常');
      }

      // 等待 ME 加载完成
      await mePromise;

    } catch (err) {
      if (err.name === 'AbortError') {
        // 用户关闭弹框，静默退出
        return;
      }
      // 加载失败：按错误类型渲染引导页（Cloudflare 过盾 / 权限不足 / 普通失败）
      renderModalError(err);
    }
  }

  /* 原生用户名片内交互：链接新标签页打开，私信/聊天按钮关闭阅读弹窗 */
  document.addEventListener('click', function (e) {
    if (!CURRENT_OVERLAY) return;
    const cardEl = getUserCardEl();
    if (!cardEl || !cardEl.contains(e.target)) return;

    const composeBtn = e.target.closest('.compose-pm, .chat-direct-message-btn, .user-card-chat-btn');
    if (composeBtn) {
      const overlayToClose = CURRENT_OVERLAY;
      setTimeout(() => {
        if (overlayToClose && typeof overlayToClose.ldpClose === 'function') {
          overlayToClose.ldpClose();
        }
      }, 0);
      return;
    }

    const a = e.target.closest('a[href]');
    if (!a || !cardEl.contains(a)) return;
    const href = a.getAttribute('href') || '';
    if (!href || href === '#' || /^javascript:/i.test(href)) return;
    let url;
    try {
      url = new URL(a.href, location.href);
    } catch (err) {
      return;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    window.open(url.href, '_blank', 'noopener,noreferrer');
    closeUserCard();
  }, true);

  /**
   * collectTopicNavList：从最近列表容器采集可见帖子标题序列，供弹窗内「上一篇 / 下一篇」使用。
   * 以 topicId 去重保序，返回 { list, index } 或 null（不足 2 篇 / 未命中当前项时）。
   */
  function collectTopicNavList(clickedAnchor) {
    const container = clickedAnchor.closest('.topic-list, .topic-list-body, .search-results, .fps-result-entries, #list-area, #main-outlet') || document;
    const anchors = container.querySelectorAll('a.title, a.raw-topic-link, a.search-link, a.search-result-topic');
    const list = [];
    const seen = new Set();
    for (let i = 0; i < anchors.length; i++) {
      const el = anchors[i];
      if (el.closest('.ldp-overlay')) continue;
      const parsed = parseTopicHref(el.getAttribute('href') || '');
      if (!parsed || !parsed.topicId) continue;
      if (seen.has(parsed.topicId)) continue;
      seen.add(parsed.topicId);
      list.push({ topicId: parsed.topicId, title: (el.textContent || '').trim() });
    }
    const clickedParsed = parseTopicHref(clickedAnchor.getAttribute('href') || '');
    if (!clickedParsed) return null;
    const index = list.findIndex((item) => item.topicId === clickedParsed.topicId);
    if (list.length > 1 && index !== -1) return { list, index };
    return null;
  }

  /* ============ 15. 拦截标题/通知点击 ============ */
  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest('a.title, a.raw-topic-link, a.search-link, a.search-result-topic, a[href*="/t/"]');
    if (!a || a.classList.contains('ldp-link-open') || a.classList.contains('ldp-f-open')) return;

    const href = a.getAttribute('href') || '';
    const parsed = parseTopicHref(href);
    if (!parsed) return;

    const inMenu = !!a.closest(MENU_PANEL_SEL);
    const inSearch = !!a.closest(SEARCH_SEL);
    const isTitle = a.classList.contains('title') || a.classList.contains('raw-topic-link')
        || a.classList.contains('search-link') || a.classList.contains('search-result-topic');

    if (!isTitle && !inMenu && !inSearch) return;

    e.preventDefault();
    e.stopPropagation();

    const { topicId, targetPostNumber } = parsed;

    if (inMenu && targetPostNumber) {
      // 通知面板点击：有具体楼层号 → 场景 C（直接跳指定楼层）
      openModal(topicId, targetPostNumber);
    } else if (isTitle || inSearch) {
      // 列表页/搜索结果点击标题 → 场景 A/B 自动判断
      // 传 0 触发"已读跳未读"逻辑，openModal 内部会检查 last_read_post_number
      const navCtx = (!inMenu && (isTitle || inSearch)) ? collectTopicNavList(a) : null;
      openModal(topicId, 0, navCtx);
    } else {
      // 其他情况（菜单里的帖子链接，无具体楼层）→ 场景 A/B
      openModal(topicId, 0);
    }
  }, true);

  /* ============ 16. 刷新后自动弹回原帖 ============ */
  function restorePendingTopic() {
    let raw = null;
    try {
      raw = sessionStorage.getItem(PENDING_TOPIC_KEY);
      // 读取后立刻清除，避免任何异常导致死循环弹窗
      if (raw) sessionStorage.removeItem(PENDING_TOPIC_KEY);
    } catch (e) {
      return;
    }
    if (!raw) return;
    let data = null;
    try { data = JSON.parse(raw); } catch (e) { return; }
    if (!data || !(Number(data.topicId) > 0)) return;
    if (Date.now() - (Number(data.ts) || 0) > PENDING_TOPIC_TTL) return;
    // 当前仍处于 Cloudflare 拦截页时不要触发
    if (document.querySelector('#challenge-running, #cf-wrapper')) return;
    setTimeout(() => {
      openModal(Number(data.topicId), Number(data.targetPostNumber) || 0);
    }, 300);
  }
  restorePendingTopic();
})();

/* ============ AI 总结模块（整合自 AI网页内容总结） ============ */
(function () {
  'use strict';

  // --- HTML 转义（用于 AI 总结内的错误提示、表单回填等拼接场景） ---
  function aiEsc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // --- 预设提示词模板 ---
  const PROMPT_TEMPLATES = [
    { title: '主贴+评论总结', content: '请总结以下帖子内容，分两部分输出：\n\n### 主贴要点\n- 概括楼主的主要观点、问题或信息\n\n### 评论综合\n- 将所有评论作为一个整体综合分析，提炼共同观点、不同立场、讨论焦点和有价值的补充信息\n- 不要逐条总结评论，也不要罗列楼层号\n\n要求准确、有条理，使用markdown格式。' },
    { title: '简短概括', content: '概括总结以下网页内容中最主要最重要的观点和事实。要求准确、有条理，不超过200字。提示：重点放在内容中最重要的少量信息上，可以使用bulletList，不要重复显然的信息（大标题）或者琐碎的细节（附属信息，页面中的其他非主要内容）。' },
    { title: '通用总结', content: '请用markdown格式全面总结以下网页内容，包含主要观点、关键信息和重要细节。总结需要完整、准确、有条理。' },
    { title: '学术论文总结', content: '请用markdown格式总结这篇学术论文，包含以下要点：\n1. 研究目的和背景\n2. 研究方法\n3. 主要发现\n4. 结论和意义\n请确保总结准确、专业，并突出论文的创新点。' },
    { title: '新闻事件总结', content: '请用markdown格式总结这则新闻，包含以下要点：\n1. 事件梗概（时间、地点、人物）\n2. 事件经过\n3. 影响和意义\n4. 各方反应\n请确保总结客观、准确，并突出新闻的重要性。' },
    { title: '时间轴梳理', content: '请将内容按时间顺序整理成清晰的时间轴：\n\n### 时间轴\n- [时间点1]：事件/进展描述\n- [时间点2]：事件/进展描述\n\n### 关键节点分析\n[分析重要时间节点的意义]\n\n注意：要突出重要时间节点，并分析其意义。' },
    { title: '观点对比', content: '请以对比的形式总结文中的不同观点或方面：\n\n### 正面观点/优势\n- 观点1\n- 观点2\n\n### 负面观点/劣势\n- 观点1\n- 观点2\n\n### 中立分析\n综合以上观点的分析和建议\n\n注意：要客观公正，论据充分。' },
    { title: '深度分析', content: '请对内容进行深度分析，包含：\n1. 表层信息提炼\n2. 深层原因分析\n3. 可能的影响和发展\n4. 个人见解和建议\n注意：分析要有洞察力，观点要有独特性，论述要有逻辑性。使用markdown格式。' },
    { title: '表格化总结', content: '请将内容重点提取并整理成markdown表格格式。表格应当包含以下列：\n| 主题/概念 | 核心要点 | 补充说明 |\n要求条理清晰，重点突出，易于阅读。' },
    { title: '要点清单', content: '请将内容整理成简洁的要点清单，要求：\n1. 用markdown的项目符号格式\n2. 每点都简洁明了（不超过20字）\n3. 按重要性排序\n4. 分类呈现（如适用）\n5. 突出关键词或数字' },
  ];

  // --- 旧版默认提示词（兼容老用户已保存的 GM_setValue） ---
  const LEGACY_DEFAULT_PROMPT = '请总结以下帖子内容，分两部分输出：1. 主贴要点：概括楼主的主要观点、问题或信息；2. 评论综合：将所有评论作为一个整体，提炼共同观点、不同立场、讨论焦点和有价值的补充信息，不要逐条总结评论。要求准确、有条理，使用markdown格式。';

  // --- 默认配置 ---
  const AI_DEFAULT_CONFIG = {
    API_URL: 'https://api.deepseek.com',
    API_KEY: '',
    MAX_TOKENS: 5000,
    PROMPT: PROMPT_TEMPLATES[0].content,
    MODEL: 'deepseek-chat'
  };

  // --- 提示词 ↔ 模板名匹配 ---
  function normalizePromptText(text) {
    return String(text || '').replace(/\r\n/g, '\n').trim();
  }

  function matchPromptTemplateTitle(promptText) {
    var normalized = normalizePromptText(promptText);
    if (!normalized || normalized === normalizePromptText(LEGACY_DEFAULT_PROMPT)) {
      return PROMPT_TEMPLATES[0].title;
    }
    var matched = PROMPT_TEMPLATES.find(function (t) {
      return normalizePromptText(t.content) === normalized;
    });
    return matched ? matched.title : '';
  }

  // --- 内置 AI 服务常量 ---
  const AI_BASE_URL = 'https://page-ag-testing-ohftxirgbn.cn-shanghai.fcapp.run';
  const AI_SP = 'G/3qNAQCvVvzkbApkuZZHh7cAaYaqq94zb7tBqXShLPVoaStbO2CqQ0qxncM5L2dxLjc6JWG6stBtP2DidNF1SX+qxMUi8pLEB9g+SYzd8EAKQCwJQlfhsSoZ8FiWM4+fCA4O81NlMsWa6fW77fGdT4uZFi3gGIZ6UVS7Wff24VO98GUhLVIbFTpxwq0binpJ7ZMp28WV2WzjBfiYvPbI2Ce3KhRe+sZOkx4paw3uou8ihyYqESjpnVjwWXMUKeCF3ZXkwHYl6FjU8n+v8UmJpRFH+VSAOvjeSO4aZ5YFzSQmq4NxG68zxTROThW2j/dxo4jAyUoiWrq3YQUa7s2tys2MyGsNbaKa4kkBqwcmNvj3Mi3z84iCAYxVJQYG6E8S5f2POcM6N3iVw2Y65ko2qWsYnQ/1sLAXLcJbVHPyTQF3iWOv2lQ8c7dPcOh4uf36NQ+GPK5d4xiKdQv1T1Nr48dKTsZGmrePXgluAf5e9q0O5FqAp34zcx2xAAzM7h0Tg6tuXc70T1Nz02OZ5BgIaUOa26fYR1mFANlua9lfE3WPyHUhbqxGVMphmz2eB5sGIb+FKkDHMBtDgdM6oE8lMMMAjwquoYeZuBVhD9JuQYSqWfYZuxA9nZDWwddRSt7mJ9jHSuxvc8eRoDuuEqcULjp/YEDbIaNsq5RkJWEvAmHagbZKnpgCbSOSluFVCTfewbTsiIOY6wp587+7AcNTAtyvkx4Ib3cPT/QXIq2KOR45cKwyGh0I+B+A9vXxi0nAEtRRUn1ata3lp3eVZR0mpYWGNI9M4H9JJPiCo65y72666JqMuztQLPMh8s4TIdoTHiB2BqfE0B+sJpC1UUXVd5BpqRkHeOeXsotPaW+IVP0zdqDso76dUpMncFfIDhOv+MBqegbaXIah19t2KRjGsDoSK4oW+Uk5gOmix3LjIsLg2iopIi1giKRipvQUDayvz6hcmfF7pm/6QkAmiBj9GQ6CMZjYF+XJbU5ITwyrZ6J9Gd9G/yxGHFPbT1awI3I75aJIA38yt0yoBGPoQe3grBNdmdI3FQDzDQzqnTM0jFE4QRfh/MsYcaDIz3h5QRy7L3ifaG+Z6/JOzjbbMNhvrJ76RpOqdrh9bGXjnu5q6EB+wt8aVVOFQEhqdKka1u9b2tjLpfZM1Lgcu+afhz80cgmrB310xx/BHSV4JY/Y/wgrznbRV9muwjLcjlAdlTy59KnfBhiNqnSdcaEkwiB/3nPmZqrzpKSV39l3eOWcbqGn0KDVZ0lC4BkeJ5ImIkWbNUvchjKstLI4S4/pf9gEhVoEt4YnsFmqeKBtkeqhoUnERFkd4WDWB7j7p7MNe5zEYyaTtJAdrTu5TxyhIqIutjRxnbc2J1zio0THC3eQXmW5x6Zm5nptroTYUnAu/A8elceUtPM4XcalIbLld9f9BQD12ZDKxnZTz9XNxL7y0IYCabEeo5nmYmGjg/55sSAtjZCy5Vv8rrdtyfu9T7RqNyDBJxesG6tJgpNkgbuqWcmIw2Zw0/DYZ7D5twabBrJJD7dwU0/dd6u3dJjjJj9uylZtwkfbq/gTlcd51YQBOoIeOUSxezNfnvvnRU2deL/KhABoTo/9IdtaQyI8z4t/eVaYLwtnO8Ov9lpGsmFe3rt0jB99CuxWzLJJdhF7t35R/6qhwhzLI2kTu714Q7MuRxRQyONX06ZNrkUu88KHvvU01W921QfxB/QzNPidcPJ2ClULKVWWSBhezksOQBUAfzxMOjo6UFTa1NvJbb1VyRj3EptJugN2GQzDCvRi+0jkph63TlLdM8rZl8Tx62CvieUTuHRS40aEGRfEtqrZd6zO3GzAVLEqYYMdKAeziiGPEyXuk/b5V59wa44TH42gwc+z6xaK/lGP0zGi2qwhrc6Ja0jjvxeomYey6hj6Cqpc6DAoHJrKkto76kCdQPiCar7GpmUZjcTqpStrmKO3bGhKi/85Iv8KHadTvtjektBSOejIjLboD6R80I+a+ukbLVShCe0zL16W6xxs6PLnz3/YqTCc0IZGSpkN6z+yH637vRfk75rsToWe1vTFt29AlP6wxt9vXrycApZV5dbp173SQE6PQqylFAV0yB8Stt4Rk2EVziwiX97LMLX+tBZtMp1xRnL7XdlPN9GUtXwTDxN7brOAWAfJyQ3P8VIu/ypiX44ebx5qolKxTvZZgQXN3g+nerVWxupHaGVQV2nGbiIhFn3HJ748Wf4wqU2VDnMu4xlTJjogxJK3ZZNiVbJHxd4ETcBKGnqH8OsB6YAo27IGWhbn58JruZcbclNVuKURLj3ckAfp6M46dVJBtxnIHGyu6dbO2EBZf9ef21OxIlfpzbsxQA6cudxcGFQYtgI/UGTCOdKBIL5dibbEj2JK1B+/Q1XANZ7hZuvWDwtYEW0/vtW9WDGxRc7QClK4452cc/aamJgx4flJ2+/Wsf/Cd5hrvUxeG7NEmSpuyO96rHf9+VDhwBDTbhIy2KVA/KseSJU+dqEHK/tBa/JjwWoT96leyd3eEvVw0bm44KrCj7HzXxN2ByPeuXaS9goDj+WLqEpNyEJkQsW3WGH/wZKTDiU2+Aj7vKmBU2ruhdZXQNOvUXakq2ejUq0pjUEpoABY37DiLod+onFl4OKSlnltU26WgQhsAKopFoN2aEb7SOAw/43lC59KLrk7aWijjFacZctO3I5bZvlOTyRk5bvplwfsXErdnbNIesp/e8edj0TIp+nATp0fvS+/AftQeVzj6fq3ag5bS/BIepMdKq6eA8qetvymlXeIdeX5x3Ml0dDdocwt/ypM++5H4lvO2Dt9Ytk6F6oDzsYQ6J5Vr37iujSpv9KcxtfIkYnGOPhd3blzKjnfQfh/dBAr3g+NTJdbDrjPwWEr2Rss9ODKWx5vrsVWEpcYWCrpDgaT2RHbfGl8lE34fcsghTJfNo+p+QIKsTd04YDMsUoANWykB9XpMAtflsKdapBEzibbQRxx2PJvj1RaTwitPcNifHJknnoSwmo/XaJ96VfxwfZ50IEX4qM3BBTMUXhpw5Sn5qKFw71HlnWCusRQieC7lLOOLvvZ8f4Ym0PfRj5E+rdlu07Knc/59rYF4NL+AGDS/UCx988ooO8j1t+ol8kQcCNeSmqxfhF9rHsEuWQIJiL0WYUAnXjZxfL/HQDXq8OxP9EkWNeL0QmieIZZgVKhXkUF6zjyOVA537y2Wx2vf3LXgRK6YVsWiCExMqidobytjUTciBnuwf237tlonQ+XRj1GHXqkFJgK8jNLAFJYGYXG4UB8IXUstAPsYEzQVDKGgS2H9BUEYmVEi2lpXmF+Y64BcfrLoT59Wkk/x0kBhJR2qCu4w9dRQasG8ILD/dhsLy1McZDfsIKWWlst4JjXzT81kMp/oUzOIF/1iuq1gZKQYdopsneekue8NQmx8J1t3tnOXEJbZky1Px7xbFdG/zORbEudTVoqMuPWIvWdQMcafByLRJxvOW7YimV8CPNIUUozGBXAOoLE1dmhYYDImm1chKxeZyN+Nirr9D2vktvXujjV3D4xMXDnQC6oMzKkXzqE3yYEURtyQPAB5fqhunhmXvKb0msOj2fqMg/UrCaUD8EebudB+LXhv2WwETPqBsvgQmwfiZlW4IiPJ2wXAo6Z1XMk2+foSgH4KzigbdoDCYKnZGFqbLijl2+MtGSb1aMHpIWEhaSgNoEpw5bC/jxaGweIlT4WhsAycdKOnxgfPm5UcTS1yexPDmS2zk1Y9W9rkmD5kzURNsu82sRZv4zYVRF5+FS0Ge4lHLHr+13/AS6eEetDvNL61M3a5dfpVZ+vO6Vkgby+HnCJyDkNSz5aLhFfY+IOsKNI6HtLYbgxwV9871GyAo9vDVY/Ro8xr9wT0kWO0mSL5k6C0RsJVuhujyVuUHwYRACG5qAtKq+zR6JjUAjJUeLn4oF9QrvLbMW5ONxvnd2UjHW7xytOpraw0hwai3mKxX6v7o0472RpajNjHHecl6r96jv+00jkRnddL5wmo7TPDs8SkobHpqhAmW9uhDMuMzg8fjotYjTqOcel955TDimMHqlkrVihUxGSVVkfYttGmrTUyUAs5GaRNH+B9F/OGZYwwr0aXJVx+qtDVsYlWav14wAthzYm8nh0rUAruq27PyxBoCgfLZUwe0oPEvVjfq3KGisKW8QMCccspRtUZ93ufMrkIYGIW/wUbmPs//maJFZaf4uH+1eRK0J6q5S26syT1P4iiHuWheZpFnCWY7zJwuy63LxdVV84GxFK10tuNgYLLJnq6dT6MPPnjPVId2OI2SbjtDcwkyYiBZmXgjy3QY8GCkM5DJvnnq9n5W2OZb3S1IJq/Y+fy5/oCmJ5ebhY/zvJ2h+yyXPmDSHGG09RQKza+jEHsz63yyomNvbKiIA6+w5yEZkGXeOuWATF9DwVO/CZUCgBqMmkvPOD5MzKp2cwkR53Qfqn+0v8BrIdh3xxBy8gKdX0fQlOky4YZIOd4ZHafnMB8UuYBVEz2qrHj0K+u9AohSXquSjKEqALAVPJSZ0rRbFgMGNhxkEg5HkUPOBpKFxMlC9TCJcplTzX04kwzqC+9s0tXYm7wsrnCVzXHr6/0cs/MkFR4Hf9XZTW9dGQtV9249EV45UkuCRWm6cE4BAZqxHMp1TuJqlyoOEHhjMS+BZyuOloRBLTNLWyOsGtws48nVPxqhw+7Edm/ZfHhPoMqigZKgkUc8LdHB3+3bTy4z+7wVIigihgVHay+SFFVyFb0Vo8PBcmuNNKe+srpIX1jaOq1ael5i8/EWuh85MHnWJvyx38CJ3euXZxuG+oGj9vy/eV15oEnJCymUewMVJhM1PoClXNO48SxtSwrIU0+7VhqicEpchPdoHPUr6FPA8uEVGqiraoMnGXknoRR75dK408dbB5YYDQiBTvu1fQz4QiOaUf6+nqu79oZqzE0B0wWx1dgIkNbzVVDYbXQQfZHYj0fGd5L/v2lVlFkmEQBNxP13PwG3Xo9B1avubxNmavmKFBR0fvlCKxHM84Klr340/0HnwNhvYOzoT4sWR+HGnyM0gp+WIlcWPIpLFH11C2HhHKWqAh5kqnxQknB+EF+ZhTP/aUPZmRY+HHdfRtDvhISXi6rrXRcViXP/9m46ciLVSR1FkBvQ8d2PnV068cY852BheiMq8H5DQ4mBxhl/2Af+og3wXJ+pNiPu1BMGcmhX+N4ETEsoUTNAWzmhQoQm4DS6mhfr3lUhsXStv4X42T7U94rMyqjLY2t5SohLLUxm4YXgziPWa0tTPb4qW6iyHULqDm6kQhimwW0ecmD2ZVy9iPlPcvaBfFAx3svXIXkozCvi/7a/1gFP5ll8FAUNG6MEl1M6wCtCf8EI6VHwblXJdg+yO';

  // --- 配置管理 ---
  function aiLoadConfig() {
    const configs = GM_getValue('saved_configs', {});
    let name = GM_getValue('CURRENT_CONFIG_NAME', '');
    if (!name || !configs[name]) {
      const names = Object.keys(configs);
      if (names.length > 0) {
        name = names[0];
        GM_setValue('CURRENT_CONFIG_NAME', name);
      } else {
        name = '默认配置';
        configs[name] = Object.assign({}, AI_DEFAULT_CONFIG);
        GM_setValue('saved_configs', configs);
        GM_setValue('CURRENT_CONFIG_NAME', name);
      }
    }
    return Object.assign({}, configs[name], { CURRENT_CONFIG_NAME: name });
  }

  function aiSaveConfig(changes) {
    const name = GM_getValue('CURRENT_CONFIG_NAME', '默认配置');
    const configs = GM_getValue('saved_configs', {});
    if (!configs[name]) configs[name] = Object.assign({}, AI_DEFAULT_CONFIG);
    configs[name] = Object.assign({}, configs[name], changes);
    GM_setValue('saved_configs', configs);
  }

  function aiGetAllConfigs() {
    return GM_getValue('saved_configs', {});
  }

  function aiApplyConfig(name) {
    const configs = GM_getValue('saved_configs', {});
    if (!configs[name]) return false;
    GM_setValue('CURRENT_CONFIG_NAME', name);
    return true;
  }

  function aiSaveConfigAs(name, config) {
    const configs = GM_getValue('saved_configs', {});
    configs[name] = Object.assign({}, config);
    GM_setValue('saved_configs', configs);
  }

  function aiDeleteConfig(name) {
    const configs = GM_getValue('saved_configs', {});
    delete configs[name];
    const names = Object.keys(configs);
    if (names.length === 0) {
      configs['默认配置'] = Object.assign({}, AI_DEFAULT_CONFIG);
      GM_setValue('CURRENT_CONFIG_NAME', '默认配置');
    } else if (name === GM_getValue('CURRENT_CONFIG_NAME', '')) {
      GM_setValue('CURRENT_CONFIG_NAME', names[0]);
    }
    GM_setValue('saved_configs', configs);
  }

  // --- 判断是否使用内置 AI ---
  function shouldUseBuiltinAI(config) {
    return !config.API_KEY;
  }

  // --- 解码内置 AI 的系统提示词 ---
  let _aiPrompt = null;
  async function decodeAIPrompt() {
    if (_aiPrompt) return _aiPrompt;
    const encoded = AI_SP;
    const binary = atob(encoded);
    const xored = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) xored[i] = binary.charCodeAt(i);
    const kb = new TextEncoder().encode('caonima');
    const compressed = new Uint8Array(xored.length);
    for (let i = 0; i < xored.length; i++) compressed[i] = xored[i] ^ kb[i % kb.length];
    const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate'));
    const reader = stream.getReader();
    const chunks = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
    const total = chunks.reduce((s, c) => s + c.length, 0);
    const result = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) { result.set(c, offset); offset += c.length; }
    _aiPrompt = new TextDecoder().decode(result);
    return _aiPrompt;
  }

  // --- Markdown 渲染器 ---
  const aiMarkdown = window.markdownit ? window.markdownit({
    html: false, linkify: true, typographer: true, breaks: true
  }) : { render: (t) => aiEsc(t).replace(/\n/g, '<br>') };

  // AI 总结内的所有链接统一在新标签页安全打开，避免跳转离开当前页面
  if (window.markdownit && aiMarkdown && aiMarkdown.renderer && aiMarkdown.renderer.rules) {
    const defaultLinkOpen = aiMarkdown.renderer.rules.link_open
      || function (tokens, idx, options, env, self) {
        return self.renderToken(tokens, idx, options);
      };
    aiMarkdown.renderer.rules.link_open = function (tokens, idx, options, env, self) {
      tokens[idx].attrSet('target', '_blank');
      tokens[idx].attrSet('rel', 'noopener noreferrer');
      return defaultLinkOpen(tokens, idx, options, env, self);
    };
  }

  function aiTypeWriter(element, text, speed, step) {
    if (speed === undefined) speed = 30;
    if (step === undefined) step = 5;
    const RENDER_INTERVAL = 50;
    let lastRenderAt = 0;
    let index = 0;
    let rafId = 0;
    let cancelled = false;
    element.innerHTML = '';
    function type(now) {
      if (cancelled) return;
      if (index < text.length) {
        index = Math.min(index + step, text.length);
        if (index < text.length) {
          const c = text.charCodeAt(index - 1);
          if (c >= 0xD800 && c <= 0xDBFF) index++;
        }
        const atEnd = index >= text.length;
        if (lastRenderAt === 0 || atEnd || now - lastRenderAt >= RENDER_INTERVAL) {
          element.innerHTML = aiMarkdown.render(text.substring(0, index));
          lastRenderAt = now;
        }
        if (!atEnd) rafId = requestAnimationFrame(type);
      } else {
        element.innerHTML = aiMarkdown.render(text);
      }
    }
    rafId = requestAnimationFrame(type);
    return function cancel() {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }

  function aiShowError(container, error) {
    container.innerHTML = '<div class="ldp-ai-error"><strong>错误：</strong> ' + aiEsc(error) + '</div>';
  }

  // --- 提取弹窗内帖子内容（主贴 + 评论区整合） ---
  function getModalContent(overlay) {
    const titleEl = overlay.querySelector('.ldp-title');
    const title = titleEl ? titleEl.textContent.trim() : '';
    const posts = overlay.querySelectorAll('.ldp-post');
    let mainContent = '';
    const comments = [];
    posts.forEach(function (post) {
      var author = post.querySelector('.ldp-author');
      var floor = post.querySelector('.ldp-floor');
      var postContent = post.querySelector('.ldp-content');
      var authorText = author ? author.textContent.trim() : '';
      var floorText = floor ? floor.textContent.trim() : '';
      var contentText = postContent ? postContent.innerText.trim() : '';
      if (!contentText) return;
      if (floorText === '#1') {
        mainContent = contentText;
      } else {
        comments.push(floorText + ' @' + authorText + '：' + contentText);
      }
    });
    let content = '标题：' + title + '\n\n【主贴内容】\n' + (mainContent || '（无）');
    if (comments.length > 0) {
      content += '\n\n【评论区内容】（共 ' + comments.length +
        ' 条评论。请将它们作为一个整体综合分析，提炼共同观点、不同立场与讨论焦点，不要逐条复述）\n';
      content += comments.join('\n');
    } else {
      content += '\n\n【评论区内容】\n（暂无评论）';
    }
    return content.trim();
  }

  // --- 提取帖子 cooked HTML 的纯文本（图片降级为占位符） ---
  function htmlToText(html) {
    if (!html) return '';
    var tmp = document.createElement('div');
    tmp.innerHTML = html;
    // 移除灯箱的尺寸信息，避免混入正文文本
    tmp.querySelectorAll('a.lightbox .meta').forEach(function (m) { m.remove(); });
    tmp.querySelectorAll('img').forEach(function (img) {
      if (img.classList.contains('emoji')) {
        img.replaceWith(img.getAttribute('alt') || '');
        return;
      }
      img.replaceWith('[图片]');
    });
    return (tmp.innerText || tmp.textContent || '').trim();
  }

  // --- 通过 API 全量抓取话题帖子（主贴 + 全部评论），构建总结用内容 ---
  var MAX_COMMENT_CHARS = 1000;   // 单条评论截断上限
  var MAX_MAIN_CHARS = 20000;     // 主贴截断上限
  var MAX_COMMENTS_TOTAL = 150000; // 评论区总字符上限（防止超出模型上下文）

  async function buildTopicContent(ctx, onProgress) {
    var data = await ctx.fetchAllTopicPosts(onProgress);
    var title = data.title || '';

    var mainContent = '';
    var commentLines = [];
    var totalLength = 0;
    var skippedCount = 0;

    data.posts.forEach(function (post) {
      // 跳过已删除帖
      if (!post.username || !post.cooked || post.deleted_at) return;

      var text = htmlToText(post.cooked);
      if (!text) return;
      if (post.post_number === 1) {
        if (text.length > MAX_MAIN_CHARS) text = text.slice(0, MAX_MAIN_CHARS) + '…';
        mainContent = text;
      } else {
        if (text.length > MAX_COMMENT_CHARS) text = text.slice(0, MAX_COMMENT_CHARS) + '…';
        var line = '#' + post.post_number + ' @' + post.username + '：' + text;
        if (totalLength + line.length > MAX_COMMENTS_TOTAL) {
          skippedCount++;
          return;
        }
        totalLength += line.length;
        commentLines.push(line);
      }
    });

    var content = '标题：' + title + '\n\n【主贴内容】\n' + (mainContent || '（无）');
    if (commentLines.length > 0) {
      content += '\n\n【评论区内容】（共 ' + commentLines.length +
        ' 条评论。请将它们作为一个整体综合分析，提炼共同观点、不同立场与讨论焦点，不要逐条复述）\n';
      content += commentLines.join('\n');
    } else {
      content += '\n\n【评论区内容】\n（暂无评论）';
    }
    if (skippedCount > 0) {
      content += '\n\n（内容过长，已省略后 ' + skippedCount + ' 条评论）';
    }
    return content.trim();
  }

  // --- 统一 AI 请求：30 秒超时，Promise 必然 settle ---
  function aiRequestJSON(url, headers, payload, signal) {
    return new Promise(function (resolve, reject) {
      if (signal && signal.aborted) {
        var abortErr = new Error('请求已取消');
        abortErr.name = 'AbortError';
        reject(abortErr);
        return;
      }
      let settled = false;
      let req = null;
      const abortReq = function () {
        if (!req || typeof req.abort !== 'function') return;
        try { req.abort(); } catch (e) { }
      };
      const onAbort = function () {
        abortReq();
        var err = new Error('请求已取消');
        err.name = 'AbortError';
        finish(reject, err);
      };
      const timer = setTimeout(function () {
        if (settled) return;
        abortReq();
        finish(reject, new Error('请求超时，请检查API URL、API Key和网络连接'));
      }, 30000);
      const finish = function (fn, value) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
        fn(value);
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      req = GM.xmlHttpRequest({
        method: 'POST',
        url: url,
        headers: headers,
        data: JSON.stringify(payload),
        onload: function (r) {
          if (r.status < 200 || r.status >= 300) {
            let msg = 'API请求失败 (' + r.status + ')';
            try {
              const err = JSON.parse(r.responseText);
              if (err && err.error && err.error.message) msg += ': ' + err.error.message;
            } catch (e) { }
            finish(reject, new Error(msg));
            return;
          }
          try { finish(resolve, JSON.parse(r.responseText)); }
          catch (e) { finish(reject, new Error(r.responseText)); }
        },
        onerror: function () { finish(reject, new Error('网络请求错误，请检查API URL和网络连接')); },
        ontimeout: function () { finish(reject, new Error('请求超时')); }
      });
    });
  }

  // --- 核心：调用 AI 总结（纯异步，只返回总结文本，不写 DOM） ---
  async function summarizeTopic(content, config, signal) {
    if (shouldUseBuiltinAI(config)) {
      const systemPrompt = await decodeAIPrompt();
      const message = '<final_system_prompt>' + config.PROMPT + '</final_system_prompt><target_content>' + content + '</target_content>';
      const data = await aiRequestJSON(AI_BASE_URL + '/v1/chat/completions',
          { 'Content-Type': 'application/json', 'Origin': location.origin }, {
        model: 'qwen3.5-flash',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: message }
        ],
        temperature: 0.7
      }, signal);
      return (data && data.choices && data.choices[0] && data.choices[0].message &&
          data.choices[0].message.content) || JSON.stringify(data, null, 2);
    }

    let apiUrl = (config.API_URL || '').trim();
    if (!apiUrl) {
      throw new Error('请先在 AI 设置中填写 API URL');
    }
    if (!config.MODEL || !config.MODEL.trim()) {
      throw new Error('请先在 AI 设置中填写模型名称');
    }
    if (apiUrl && !apiUrl.endsWith('/chat/completions')) {
      apiUrl = apiUrl.replace(/\/+$/, '') + '/chat/completions';
    }
    const data2 = await aiRequestJSON(apiUrl,
        { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + config.API_KEY }, {
      model: config.MODEL,
      messages: [
        { role: 'system', content: config.PROMPT },
        { role: 'user', content: content }
      ],
      max_tokens: config.MAX_TOKENS,
      temperature: 0.7,
      stream: false
    }, signal);
    if (!data2 || !data2.choices || !data2.choices[0] || !data2.choices[0].message) {
      throw new Error('API 返回格式异常：' + JSON.stringify(data2, null, 2));
    }
    return data2.choices[0].message.content;
  }

  // --- 本帖上下文追问（Follow-up Q&A） ---
  const QA_SYSTEM_PROMPT = '你是帖子阅读助手。请严格基于提供的原帖、评论内容以及此前生成的总结，准确、简洁地回答用户的追问。使用 Markdown 格式；如果原帖和评论中未提及相关信息，请直接说明，不要编造。';

  async function askFollowUpQuestion(topicContent, summaryText, qaHistory, question, config, signal) {
    const recentHistory = Array.isArray(qaHistory) ? qaHistory.slice(-12) : [];
    if (shouldUseBuiltinAI(config)) {
      const systemPrompt = await decodeAIPrompt();
      const lines = [];
      lines.push('<final_system_prompt>' + QA_SYSTEM_PROMPT + '</final_system_prompt>');
      lines.push('<target_content>');
      lines.push('【原帖与评论内容】');
      lines.push(topicContent || '');
      lines.push('');
      lines.push('【此前生成的总结】');
      lines.push(summaryText || '');
      if (recentHistory.length) {
        lines.push('');
        lines.push('【此前的追问与回答】');
        recentHistory.forEach(function (item) {
          lines.push('问：' + (item.q || ''));
          lines.push('答：' + (item.a || ''));
        });
      }
      lines.push('');
      lines.push('【本次追问】');
      lines.push(question || '');
      lines.push('</target_content>');
      const message = lines.join('\n');
      const data = await aiRequestJSON(AI_BASE_URL + '/v1/chat/completions',
          { 'Content-Type': 'application/json', 'Origin': location.origin }, {
        model: 'qwen3.5-flash',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: message }
        ],
        temperature: 0.7
      }, signal);
      return (data && data.choices && data.choices[0] && data.choices[0].message &&
          data.choices[0].message.content) || JSON.stringify(data, null, 2);
    }

    let apiUrl = (config.API_URL || '').trim();
    if (!apiUrl) {
      throw new Error('请先在 AI 设置中填写 API URL');
    }
    if (!config.MODEL || !config.MODEL.trim()) {
      throw new Error('请先在 AI 设置中填写模型名称');
    }
    if (apiUrl && !apiUrl.endsWith('/chat/completions')) {
      apiUrl = apiUrl.replace(/\/+$/, '') + '/chat/completions';
    }
    const messages = [
      { role: 'system', content: QA_SYSTEM_PROMPT },
      { role: 'user', content: '【原帖与评论内容】\n' + (topicContent || '') },
      { role: 'assistant', content: summaryText || '' }
    ];
    recentHistory.forEach(function (item) {
      messages.push({ role: 'user', content: item.q || '' });
      messages.push({ role: 'assistant', content: item.a || '' });
    });
    messages.push({ role: 'user', content: question || '' });
    const data2 = await aiRequestJSON(apiUrl,
        { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + config.API_KEY }, {
      model: config.MODEL,
      messages: messages,
      max_tokens: config.MAX_TOKENS,
      temperature: 0.7,
      stream: false
    }, signal);
    if (!data2 || !data2.choices || !data2.choices[0] || !data2.choices[0].message) {
      throw new Error('API 返回格式异常：' + JSON.stringify(data2, null, 2));
    }
    return data2.choices[0].message.content;
  }

  // --- Token 估算 ---
  function estimateTokens(text) {
    if (!text) return 0;
    var enChars = 0, cnChars = 0;
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (/^[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]$/.test(ch)) cnChars++;
      else if (/\S/.test(ch)) enChars++;
    }
    return Math.round(enChars * 0.3 + cnChars * 0.6);
  }

  function formatTokenCount(n) {
    if (n >= 1000) {
      var k = n / 1000;
      return k >= 100 ? k.toFixed(0) + 'k' : k.toFixed(1) + 'k';
    }
    return String(n);
  }

  // --- AI 面板初始化 ---
  function initAISummary(overlay, ctx) {
    var btn = overlay.querySelector('.ldp-f-aisummary');
    if (!btn) return;

    var aiOverlay = overlay.querySelector('.ldp-ai-overlay');
    var aiContent = aiOverlay.querySelector('.ldp-ai-content');
    var aiSummaryBody = aiOverlay.querySelector('.ldp-ai-summary-body');
    var qaListEl = aiOverlay.querySelector('.ldp-ai-qa-list');
    var qaBarEl = aiOverlay.querySelector('.ldp-ai-qa-bar');
    var qaToggleBtn = aiOverlay.querySelector('.ldp-ai-qa-toggle');
    var qaInput = aiOverlay.querySelector('.ldp-ai-qa-input');
    var qaSendBtn = aiOverlay.querySelector('.ldp-ai-qa-send');

    // 追问输入栏抽屉：显隐由 .is-open 类驱动（配合 CSS Grid 过渡动画）
    function setQaBarOpen(open) {
      if (!qaBarEl) return;
      var isOpen = !!open;
      qaBarEl.classList.toggle('is-open', isOpen);
      qaBarEl.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
      if (qaToggleBtn) qaToggleBtn.classList.toggle('is-active', isOpen);
      if (!isOpen && document.activeElement === qaInput) {
        try { qaInput.blur(); } catch (e) { }
      }
    }
    var aiClose = aiOverlay.querySelector('.ldp-ai-close');
    var aiRetry = aiOverlay.querySelector('.ldp-ai-retry');
    var aiCopy = aiOverlay.querySelector('.ldp-ai-copy');
    var aiSettingsBtn = aiOverlay.querySelector('.ldp-ai-settings-btn');
    var aiPromptSelect = aiOverlay.querySelector('.ldp-ai-prompt-select');
    var aiTitleEl = aiOverlay.querySelector('.ldp-ai-title');
    var aiToast = overlay.querySelector('.ldp-ai-toast');
    var aiToastText = aiToast.querySelector('.ldp-ai-toast-text');

    // 底栏「总结风格」回显：仅当提示词不属于任何预设模板时才展示自定义项
    function syncPromptSelect() {
      var matchedTitle = matchPromptTemplateTitle(aiLoadConfig().PROMPT);
      var optionsHtml = '';
      if (!matchedTitle) optionsHtml += '<option value="">自定义提示词</option>';
      optionsHtml += PROMPT_TEMPLATES.map(function (t) {
        return '<option value="' + t.title + '">' + t.title + '</option>';
      }).join('');
      aiPromptSelect.innerHTML = optionsHtml;
      aiPromptSelect.value = matchedTitle;
    }
    syncPromptSelect();

    // --- 每个弹窗独立的总结状态机 ---
    var defaultBtnHtml = btn.innerHTML;
    var sparkleSvg = (defaultBtnHtml.match(/<svg[\s\S]*?<\/svg>/) || [''])[0];
    var state = 'idle';          // 'idle' | 'loading' | 'done' | 'error'
    var summaryText = '';        // 当前弹窗缓存的总结原文
    var hasUnread = false;       // 后台完成/失败后尚未被用户查看
    var stageText = '总结中…';    // loading 时底栏按钮的精简进度
    var runToken = 0;            // 请求序号，用于忽略过期回调
    var cancelTypeWriter = null; // 取消进行中的打字机动画
    var toastTimer = 0;          // 轻提示自动淡出定时器
    var toastHideTimer = 0;      // 淡出后再置 hidden
    var aiAbortController = null; // 当前 AI 请求的中止控制器
    var copyTimer = 0;            // 「已复制！」恢复定时器
    var cachedContent = '';       // 首次全量抓取的原帖+评论内容，供追问复用
    var qaHistory = [];           // 追问历史：[{ q, a }]
    var qaLoading = false;        // 追问请求进行中
    var qaAbortController = null; // 当前追问请求的中止控制器
    var cancelQaTypeWriter = null; // 取消追问打字机动画
    var qaTargetEl = null;        // 当前追问回答写入的节点
    var qaAnswerText = '';        // 当前追问回答的完整文本（打字机落地用）

    function updateButtonUI() {
      btn.classList.remove('is-loading', 'is-done', 'is-error');
      aiClose.title = state === 'loading' ? '收起到后台（继续生成）' : '关闭';
      if (state === 'loading') {
        btn.classList.add('is-loading');
        btn.innerHTML = '<span class="ldp-ai-btn-spinner"></span><span>' + stageText + '</span>';
        btn.title = 'AI 正在后台总结，点击可查看进度';
      } else if (state === 'done') {
        btn.classList.add('is-done');
        btn.innerHTML = sparkleSvg + '<span>查看总结</span>' +
          (hasUnread ? '<span class="ldp-ai-dot"></span>' : '');
        btn.title = '查看已生成的 AI 总结';
      } else if (state === 'error') {
        btn.classList.add('is-error');
        btn.innerHTML = sparkleSvg + '<span>总结失败</span>' +
          (hasUnread ? '<span class="ldp-ai-dot"></span>' : '');
        btn.title = '总结失败，点击查看详情或重试';
      } else {
        btn.innerHTML = defaultBtnHtml;
        btn.title = '后台生成 AI 总结';
      }
    }

    function hideToast() {
      clearTimeout(toastTimer);
      toastTimer = 0;
      aiToast.classList.remove('show');
      clearTimeout(toastHideTimer);
      toastHideTimer = setTimeout(function () {
        if (!aiToast.classList.contains('show')) aiToast.hidden = true;
      }, 220);
    }

    function showToast(text, isError) {
      if (!overlay.isConnected || !aiOverlay.hidden) return;
      aiToastText.textContent = text;
      aiToast.classList.toggle('is-error', !!isError);
      clearTimeout(toastTimer);
      if (aiToast.hidden) aiToast.hidden = false;
      aiToast.classList.add('show');
      toastTimer = setTimeout(hideToast, 4000);
    }

    aiToast.addEventListener('mouseenter', function () { clearTimeout(toastTimer); });
    aiToast.addEventListener('mouseleave', function () {
      clearTimeout(toastTimer);
      toastTimer = setTimeout(hideToast, 1800);
    });
    aiToast.addEventListener('click', function () { hideToast(); showPanel(); });

    function showPanel() {
      aiOverlay.hidden = false;
      hasUnread = false;
      hideToast();
      updateButtonUI();
    }
    function hidePanel() {
      aiOverlay.hidden = true;
      // 收起面板时停止打字机动画，已生成则直接出终稿
      if (cancelTypeWriter) {
        cancelTypeWriter();
        cancelTypeWriter = null;
        if (state === 'done' && summaryText) {
          aiSummaryBody.innerHTML = aiMarkdown.render(summaryText);
        }
      }
      if (cancelQaTypeWriter) {
        cancelQaTypeWriter();
        cancelQaTypeWriter = null;
        if (qaTargetEl && qaAnswerText) {
          qaTargetEl.innerHTML = aiMarkdown.render(qaAnswerText);
        }
      }
    }

    function renderLoadingInPanel(msg) {
      aiSummaryBody.innerHTML = '<div class="ldp-ai-loading"><div class="ldp-ai-spinner"></div><span>' + msg +
        '</span><span class="ldp-ai-loading-sub">可随时点击右上角 × 或按 Esc 返回阅读，生成完成后将在底部提醒</span></div>';
    }

    async function startSummarize(options) {
      if (state === 'loading') return;
      var myToken = ++runToken;
      if (aiAbortController) {
        try { aiAbortController.abort(); } catch (e) { }
        aiAbortController = null;
      }
      var aiSignal = null;
      try {
        aiAbortController = new AbortController();
        aiSignal = aiAbortController.signal;
      } catch (e) {
        aiAbortController = null;
        aiSignal = null;
      }
      if (cancelTypeWriter) { cancelTypeWriter(); cancelTypeWriter = null; }
      // 重置追问相关状态（重新总结即开启新会话）
      if (qaAbortController) {
        try { qaAbortController.abort(); } catch (e) { }
        qaAbortController = null;
      }
      if (cancelQaTypeWriter) { cancelQaTypeWriter(); cancelQaTypeWriter = null; }
      qaLoading = false;
      qaHistory = [];
      qaTargetEl = null;
      qaAnswerText = '';
      cachedContent = '';
      if (qaListEl) { qaListEl.innerHTML = ''; qaListEl.hidden = true; }
      setQaBarOpen(false);
      if (qaToggleBtn) qaToggleBtn.hidden = true;
      state = 'loading';
      hasUnread = false;
      summaryText = '';
      stageText = '获取评论…';  // 首次点击在后台静默生成，不弹遮罩
      hideToast();
      aiTitleEl.textContent = '正在总结...';
      updateButtonUI();
      renderLoadingInPanel('正在获取全部评论...');
      if (options && options.openPanel) showPanel();

      var content = '';
      try {
        if (ctx && typeof ctx.fetchAllTopicPosts === 'function') {
          content = await buildTopicContent(ctx, function (done, total) {
            if (myToken !== runToken || !overlay.isConnected) return;
            stageText = total > 1 ? '抓取 ' + done + '/' + total + '…' : '获取评论…';
            updateButtonUI();
            renderLoadingInPanel('正在获取全部评论（' + done + '/' + total + ' 批）...');
          });
        } else {
          content = getModalContent(overlay);
        }
      } catch (e) {
        if ((e && e.name === 'AbortError') || myToken !== runToken || !overlay.isConnected) return;
        console.warn('[LDP AI] 全量抓取评论失败，回退为当前已加载内容：', e);
        content = getModalContent(overlay);
      }
      if (myToken !== runToken || !overlay.isConnected) return;
      cachedContent = content;

      if (!content.trim()) {
        state = 'error';
        stageText = '总结失败';
        aiTitleEl.textContent = 'AI 总结';
        aiShowError(aiSummaryBody, '未获取到帖子内容');
        hasUnread = aiOverlay.hidden;
        updateButtonUI();
        if (hasUnread) showToast('AI 总结失败 · 点击查看', true);
        return;
      }

      var config = aiLoadConfig();
      stageText = '总结中…';
      updateButtonUI();
      renderLoadingInPanel('正在生成总结...');

      try {
        var summary = await summarizeTopic(content, config, aiSignal);
        if (myToken !== runToken || !overlay.isConnected) return;
        state = 'done';
        summaryText = summary;
        var inputTokens = estimateTokens(content) + estimateTokens(config.PROMPT);
        var outputTokens = estimateTokens(summary);
        aiTitleEl.innerHTML = 'AI 总结 <span class="ldp-ai-token">\u2191 ' + formatTokenCount(inputTokens) +
          ' tokens &nbsp; \u2193 ' + formatTokenCount(outputTokens) + ' tokens</span>';
        if (aiOverlay.hidden) {
          // 面板隐藏时直接出终稿，点开即为完整内容，不再播放冗余打字机
          aiSummaryBody.innerHTML = aiMarkdown.render(summary);
          hasUnread = true;
          updateButtonUI();
          showToast('AI 总结已完成 · 点击查看', false);
        } else {
          hasUnread = false;
          updateButtonUI();
          cancelTypeWriter = aiTypeWriter(aiSummaryBody, summary, 30, 5);
        }
        // 追问输入栏默认折叠：仅露出底栏「追问」切换按钮
        setQaBarOpen(false);
        if (qaToggleBtn) qaToggleBtn.hidden = false;
      } catch (error) {
        if (error && error.name === 'AbortError') return;
        if (myToken !== runToken || !overlay.isConnected) return;
        state = 'error';
        stageText = '总结失败';
        aiTitleEl.textContent = 'AI 总结';
        aiShowError(aiSummaryBody, error.message || '生成失败');
        hasUnread = aiOverlay.hidden;
        updateButtonUI();
        if (hasUnread) showToast('AI 总结失败 · 点击查看', true);
      }
    }

    // --- 本帖上下文 AI 追问：发送一条追问并流式渲染回答 ---
    async function sendFollowUp() {
      if (state !== 'done' || qaLoading || !cachedContent) return;
      var question = (qaInput.value || '').trim();
      if (!question) return;
      if (cancelQaTypeWriter) {
        cancelQaTypeWriter();
        cancelQaTypeWriter = null;
        if (qaTargetEl && qaAnswerText) qaTargetEl.innerHTML = aiMarkdown.render(qaAnswerText);
      }
      qaLoading = true;
      qaInput.disabled = true;
      qaSendBtn.disabled = true;
      var sendLabel = qaSendBtn.textContent;
      qaSendBtn.textContent = '思考中…';
      qaInput.value = '';
      if (qaListEl) qaListEl.hidden = false;
      // 用户问题节点（textContent 防 XSS）
      var itemEl = document.createElement('div');
      itemEl.className = 'ldp-ai-qa-item';
      var qEl = document.createElement('div');
      qEl.className = 'ldp-ai-qa-item-q';
      qEl.textContent = question;
      var aEl = document.createElement('div');
      aEl.className = 'ldp-ai-qa-item-a';
      var aBody = document.createElement('div');
      aBody.className = 'ldp-ai-qa-answer-body';
      aBody.innerHTML = '<span class="ldp-ai-qa-thinking"><span class="ldp-ai-spinner"></span>正在思考…</span>';
      aEl.appendChild(aBody);
      itemEl.appendChild(qEl);
      itemEl.appendChild(aEl);
      if (qaListEl) qaListEl.appendChild(itemEl);
      qaTargetEl = aBody;
      qaAnswerText = '';
      aiContent.scrollTop = aiContent.scrollHeight;

      var myToken = runToken;
      if (qaAbortController) {
        try { qaAbortController.abort(); } catch (e) { }
        qaAbortController = null;
      }
      var qaSignal = null;
      try {
        qaAbortController = new AbortController();
        qaSignal = qaAbortController.signal;
      } catch (e) {
        qaAbortController = null;
        qaSignal = null;
      }
      try {
        var answer = await askFollowUpQuestion(cachedContent, summaryText, qaHistory, question, aiLoadConfig(), qaSignal);
        if (myToken !== runToken || !overlay.isConnected) return;
        qaAnswerText = answer;
        qaHistory.push({ q: question, a: answer });
        if (aiOverlay.hidden) {
          aBody.innerHTML = aiMarkdown.render(answer);
        } else {
          cancelQaTypeWriter = aiTypeWriter(aBody, answer, 30, 5);
          aiContent.scrollTop = aiContent.scrollHeight;
        }
        aiContent.scrollTop = aiContent.scrollHeight;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        if (myToken !== runToken || !overlay.isConnected) return;
        aiShowError(aBody, (err && err.message) || '追问失败');
      } finally {
        if (myToken === runToken && overlay.isConnected) {
          qaLoading = false;
          qaInput.disabled = false;
          qaSendBtn.disabled = false;
          qaSendBtn.textContent = sendLabel || '发送';
          if (!aiOverlay.hidden) { try { qaInput.focus(); } catch (e) { } }
        }
      }
    }

    // 弹窗关闭时终止动画与定时器，避免过期回调污染新弹窗
    function cleanup() {
      runToken++;
      if (aiAbortController) {
        try { aiAbortController.abort(); } catch (e) { }
        aiAbortController = null;
      }
      clearTimeout(toastTimer);
      clearTimeout(toastHideTimer);
      toastTimer = 0;
      if (cancelTypeWriter) { cancelTypeWriter(); cancelTypeWriter = null; }
      if (qaAbortController) {
        try { qaAbortController.abort(); } catch (e) { }
        qaAbortController = null;
      }
      if (cancelQaTypeWriter) { cancelQaTypeWriter(); cancelQaTypeWriter = null; }
      qaLoading = false;
      clearTimeout(copyTimer);
      copyTimer = 0;
      aiToast.classList.remove('show');
      // 随阅读弹窗关闭一并清理 AI 设置弹窗
      var setOverlayEl = document.querySelector('.ldp-ai-set-overlay');
      if (setOverlayEl) {
        if (typeof setOverlayEl._ldpClose === 'function') setOverlayEl._ldpClose();
        else setOverlayEl.remove();
      }
    }
    overlay.ldpAiCleanup = cleanup;
    overlay.ldpAiHidePanel = hidePanel;

    // AI总结按钮：idle 后台静默生成 / loading 切换进度面板 / done 直接展示缓存
    btn.addEventListener('click', function () {
      if (state === 'idle') {
        startSummarize({ openPanel: false });
      } else if (state === 'loading') {
        if (aiOverlay.hidden) showPanel(); else hidePanel();
      } else {
        showPanel();
      }
    });

    // 关闭
    aiClose.addEventListener('click', hidePanel);

    // 重新总结（用户主动发起时才展开面板）
    aiRetry.addEventListener('click', function () { startSummarize({ openPanel: true }); });

    // 追问：底栏按钮切换输入栏抽屉、点击发送与回车提交
    if (qaToggleBtn) qaToggleBtn.addEventListener('click', function () {
      var nextOpen = !qaBarEl.classList.contains('is-open');
      setQaBarOpen(nextOpen);
      if (nextOpen) {
        try { qaInput.focus({ preventScroll: true }); } catch (e) { try { qaInput.focus(); } catch (e2) { } }
      }
    });
    if (qaSendBtn) qaSendBtn.addEventListener('click', function () { sendFollowUp(); });
    if (qaInput) qaInput.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
      e.preventDefault();
      sendFollowUp();
    });

    // 复制
    aiCopy.addEventListener('click', function () {
      if (!summaryText) { alert('总结内容尚未生成。'); return; }
      var copyText = summaryText;
      if (qaHistory.length) {
        copyText = summaryText + '\n\n' + qaHistory.map(function (item) {
          return '**问：** ' + item.q + '\n\n**答：** ' + item.a;
        }).join('\n\n');
      }
      navigator.clipboard.writeText(copyText).then(function () {
        var span = aiCopy.querySelector('span');
        clearTimeout(copyTimer);
        span.textContent = '已复制！';
        span.style.color = '#52c41a';
        copyTimer = setTimeout(function () {
          span.textContent = '复制';
          span.style.color = '';
          copyTimer = 0;
        }, 2000);
      }).catch(function () { alert('复制失败'); });
    });

    // 设置
    aiSettingsBtn.addEventListener('click', function () { showSettingsDialog(); });

    // 提示词模板切换
    aiPromptSelect.addEventListener('change', function (e) {
      var template = PROMPT_TEMPLATES.find(function (t) { return t.title === e.target.value; });
      if (template) {
        aiSaveConfig({ PROMPT: template.content });
      }
      syncPromptSelect();
    });

    // --- 设置弹窗 ---
    function showSettingsDialog() {
      var existing = document.querySelector('.ldp-ai-set-overlay');
      if (existing) {
        if (typeof existing._ldpClose === 'function') existing._ldpClose();
        else existing.remove();
      }

      var config = aiLoadConfig();
      var allConfigs = aiGetAllConfigs();
      var configNames = Object.keys(allConfigs);

      var setOverlay = document.createElement('div');
      setOverlay.className = 'ldp-ai-set-overlay';

      var configOptions = configNames.map(function (name) {
        return '<option value="' + aiEsc(name) + '"' + (name === config.CURRENT_CONFIG_NAME ? ' selected' : '') + '>' + aiEsc(name) + '</option>';
      }).join('');

      setOverlay.innerHTML =
        '<div class="ldp-ai-set-panel">' +
          '<h3>⚙ AI 总结设置</h3>' +
          '<div class="ldp-ai-set-group">' +
            '<label for="ldp-ai-config-select">配置管理</label>' +
            '<div class="ldp-ai-set-row">' +
              '<select id="ldp-ai-config-select">' + configOptions + '</select>' +
              '<button class="ldp-ai-set-new" style="padding:6px 12px;border:1px solid var(--primary-low,#d9d9d9);border-radius:6px;cursor:pointer;font-size:13px;height:32px;background:var(--secondary,#fff);color:var(--primary-medium,#595959);">新建</button>' +
              '<button class="ldp-ai-set-del-btn" style="padding:6px 12px;border:1px solid #ffccc7;border-radius:6px;cursor:pointer;font-size:13px;height:32px;background:var(--secondary,#fff);color:#ff4d4f;">删除</button>' +
            '</div>' +
          '</div>' +
          '<div class="ldp-ai-set-group">' +
            '<label for="ldp-ai-font-size">字体大小 <span style="font-size:12px;opacity:.6;">（阅读弹窗与 AI 总结，拖动立即生效）</span></label>' +
            '<div class="ldp-ai-set-row">' +
              '<input type="range" id="ldp-ai-font-size" min="12" max="24" step="1" value="' + (parseInt(GM_getValue('LDP_FONT_SIZE', '16'), 10) || 16) + '">' +
              '<span class="ldp-ai-font-value">' + (parseInt(GM_getValue('LDP_FONT_SIZE', '16'), 10) || 16) + 'px</span>' +
            '</div>' +
          '</div>' +
          '<div class="ldp-ai-set-group">' +
            '<label>API URL <span style="font-size:12px;opacity:.6;">（不用写 /chat/completions 后缀）</span></label>' +
            '<input type="text" id="ldp-ai-api-url" placeholder="例如: https://api.deepai.com">' +
          '</div>' +
          '<div class="ldp-ai-set-group">' +
            '<label>API Key <span style="font-size:12px;opacity:.6;">（留空则使用内置 AI）</span></label>' +
            '<div class="ldp-ai-set-row">' +
              '<input type="text" id="ldp-ai-api-key" autocomplete="off" placeholder="留空使用内置 AI" style="flex:1;min-width:0;">' +
              '<button type="button" class="ldp-ai-key-clear" style="padding:6px 12px;border:1px solid var(--primary-low,#d9d9d9);border-radius:6px;cursor:pointer;font-size:13px;height:32px;background:var(--secondary,#fff);color:var(--primary-medium,#595959);flex:none;">清空</button>' +
            '</div>' +
          '</div>' +
          '<div class="ldp-ai-set-group">' +
            '<label>模型</label>' +
            '<input type="text" id="ldp-ai-model" placeholder="例如: deepseek-chat">' +
          '</div>' +
          '<div class="ldp-ai-set-group">' +
            '<label>最大 Token 数</label>' +
            '<input type="number" id="ldp-ai-max-tokens" min="100" max="128000">' +
          '</div>' +
          '<div class="ldp-ai-set-group">' +
            '<label>总结提示词</label>' +
            '<textarea id="ldp-ai-prompt" placeholder="输入总结提示词..."></textarea>' +
          '</div>' +
          '<div class="ldp-ai-set-group">' +
            '<label>预设提示词</label>' +
            '<div class="ldp-ai-set-row">' +
              '<select id="ldp-ai-template-select">' +
                '<option value="">自定义提示词</option>' +
                PROMPT_TEMPLATES.map(function (t) { return '<option value="' + t.title + '">' + t.title + '</option>'; }).join('') +
              '</select>' +
            '</div>' +
          '</div>' +
          '<div class="ldp-ai-set-actions">' +
            '<button class="ldp-ai-set-cancel">关闭</button>' +
            '<button class="ldp-ai-set-save">保存</button>' +
          '</div>' +
        '</div>';

      document.body.appendChild(setOverlay);

      var configSelect = setOverlay.querySelector('#ldp-ai-config-select');
      var newBtn = setOverlay.querySelector('.ldp-ai-set-new');
      var delBtn = setOverlay.querySelector('.ldp-ai-set-del-btn');
      var saveBtn = setOverlay.querySelector('.ldp-ai-set-save');
      var cancelBtn = setOverlay.querySelector('.ldp-ai-set-cancel');
      var apiKeyInput = setOverlay.querySelector('#ldp-ai-api-key');
      var templateSelect = setOverlay.querySelector('#ldp-ai-template-select');
      var fontSizeInput = setOverlay.querySelector('#ldp-ai-font-size');
      var fontSizeValue = setOverlay.querySelector('.ldp-ai-font-value');

      populateForm(config);
      // 表单已由 populateForm(config) 通过 DOM 属性回填，这里仅监听预设模板切换

      // 字体大小：即时生效并单独保存（显示偏好，不随配置切换变化）
      fontSizeInput.addEventListener('input', function () {
        var v = parseInt(fontSizeInput.value, 10) || 16;
        fontSizeValue.textContent = v + 'px';
        document.documentElement.style.setProperty('--ldp-font-size', v + 'px');
        GM_setValue('LDP_FONT_SIZE', String(v));
      });

      function collectConfig() {
        return {
          API_URL: setOverlay.querySelector('#ldp-ai-api-url').value.trim(),
          API_KEY: apiKeyInput.dataset.realValue || '',
          MODEL: setOverlay.querySelector('#ldp-ai-model').value.trim(),
          MAX_TOKENS: parseInt(setOverlay.querySelector('#ldp-ai-max-tokens').value) || 5000,
          PROMPT: setOverlay.querySelector('#ldp-ai-prompt').value.trim() || AI_DEFAULT_CONFIG.PROMPT
        };
      }

      function populateForm(cfg) {
        setOverlay.querySelector('#ldp-ai-api-url').value = cfg.API_URL || '';
        apiKeyInput.value = cfg.API_KEY ? '●'.repeat(16) : '';
        apiKeyInput.dataset.realValue = cfg.API_KEY || '';
        delete apiKeyInput.dataset.prevValue;
        delete apiKeyInput.dataset.dirty;
        setOverlay.querySelector('#ldp-ai-model').value = cfg.MODEL || '';
        setOverlay.querySelector('#ldp-ai-max-tokens').value = cfg.MAX_TOKENS || 5000;
        setOverlay.querySelector('#ldp-ai-prompt').value = cfg.PROMPT || '';
        templateSelect.value = matchPromptTemplateTitle(cfg.PROMPT) || '';
      }

      // 配置切换
      configSelect.addEventListener('change', function (e) {
        var name = e.target.value;
        if (name && aiApplyConfig(name)) {
          var cfg = aiLoadConfig();
          populateForm(cfg);
          syncPromptSelect();
        }
      });

      // 新建配置
      newBtn.addEventListener('click', function () {
        var rawName = prompt('请输入新配置名称：', '新配置');
        if (rawName === null) return;
        var newName = rawName.trim();
        if (!newName) { alert('配置名称不能为空'); return; }
        if (Object.prototype.hasOwnProperty.call(allConfigs, newName)) { alert('配置名已存在'); return; }
        aiSaveConfigAs(newName, collectConfig());
        aiApplyConfig(newName);
        syncPromptSelect();
        closeDialog();
        showSettingsDialog();
      });

      // 删除配置
      delBtn.addEventListener('click', function () {
        var name = configSelect.value;
        if (!name) return;
        if (!confirm('确定要删除配置"' + name + '"吗？')) return;
        aiDeleteConfig(name);
        syncPromptSelect();
        closeDialog();
        showSettingsDialog();
      });

      // API Key 输入框处理（保持 type="text" + ● 掩码，避免触发浏览器密码保存）
      var keyClearBtn = setOverlay.querySelector('.ldp-ai-key-clear');
      apiKeyInput.addEventListener('focus', function () {
        if (apiKeyInput.dataset.realValue) {
          apiKeyInput.dataset.prevValue = apiKeyInput.dataset.realValue;
          apiKeyInput.dataset.dirty = '0';
          apiKeyInput.value = '';
        }
      });
      apiKeyInput.addEventListener('input', function () {
        apiKeyInput.dataset.dirty = '1';
      });
      apiKeyInput.addEventListener('blur', function () {
        var newVal = apiKeyInput.value.trim();
        if (newVal) {
          apiKeyInput.dataset.realValue = newVal;
          apiKeyInput.value = '●'.repeat(16);
        } else if (apiKeyInput.dataset.dirty === '1') {
          apiKeyInput.dataset.realValue = '';
          apiKeyInput.value = '';
        } else if (apiKeyInput.dataset.prevValue) {
          apiKeyInput.dataset.realValue = apiKeyInput.dataset.prevValue;
          apiKeyInput.value = '●'.repeat(16);
        }
        delete apiKeyInput.dataset.prevValue;
        delete apiKeyInput.dataset.dirty;
      });
      if (keyClearBtn) {
        keyClearBtn.addEventListener('click', function () {
          apiKeyInput.value = '';
          apiKeyInput.dataset.realValue = '';
          delete apiKeyInput.dataset.prevValue;
          delete apiKeyInput.dataset.dirty;
        });
      }

      // 预设提示词
      templateSelect.addEventListener('change', function (e) {
        var template = PROMPT_TEMPLATES.find(function (t) { return t.title === e.target.value; });
        if (template) {
          setOverlay.querySelector('#ldp-ai-prompt').value = template.content;
        }
      });

      // 保存
      saveBtn.addEventListener('click', function () {
        aiSaveConfig(collectConfig());
        syncPromptSelect();
        closeDialog();
      });

      // 关闭（点击遮罩或按钮）
      var escHandler = function (e) {
        if (e.key === 'Escape') {
          closeDialog();
        }
      };
      function closeDialog() {
        document.removeEventListener('keydown', escHandler);
        setOverlay.remove();
      }
      setOverlay._ldpClose = closeDialog;
      cancelBtn.addEventListener('click', closeDialog);
      setOverlay.addEventListener('click', function (e) {
        if (e.target === setOverlay) closeDialog();
      });
      document.addEventListener('keydown', escHandler);
    }
  }

  // 导出
  window.__LDP_AI__ = { initAISummary: initAISummary };
})();
