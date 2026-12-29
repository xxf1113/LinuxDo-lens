# LinuxDo 增强阅读 + AI 总结 — Agent 交接文档

> 更新时间：2026-12-29  
> 交接版本：`v1.6.60`（文件 4614 行，约 211 KB）  
> 仓库：`D:\APP\LinuxDo增强阅读+AI总结`  
> 远程：`https://github.com/xxf1113/LinuxDo-lens.git`  
> 分支：`main`（本地与 `origin/main` 一致）  
> 当前提交：见 `git log -1`；最新发布为 tag `v1.6.60` + GitHub Release（`v1.6.50` 之后的加载态极光 / 骨架屏、上一篇下一篇、AI 追问与顶栏无框图标改动已随本次发布归档）


---

## 1. 项目定位

面向 [LinuxDo](https://linux.do/) 的 Tampermonkey / Violentmonkey 用户脚本，单文件油猴脚本，没有构建系统、没有 npm 工程。

核心能力：

- 列表页 / 搜索页 / 通知面板点击标题，在弹窗中阅读整帖，不离开列表页。
- 基于 Discourse 嵌套树 API（`/n/-/`）还原楼中楼层级；通知链接与「已读跳未读」走扁平流精确定位。
- 点赞、回复（支持 `Ctrl+V` 粘贴上传图片）、Boost（含按 Enter 直接发送）、收藏、图片灯箱、视频占位播放、KaTeX 公式。
- 按真实停留时长批量上报已读进度（`/topics/timings`）。
- 右侧竖排楼层导航胶囊、上下双向懒加载、骨架屏。
- AI 总结：**后台静默生成 + 底栏多状态按钮 + 轻提示胶囊 + 每弹窗独立结果缓存**；支持零配置内置 AI 与任意 OpenAI 兼容 API；10 种预设提示词模板。
- 点击弹窗内头像，唤起 Discourse 原生 `#user-card` 用户名片（不手写卡片）。

---

## 2. 文件职责

| 文件 | 作用 | 注意事项 |
|---|---|---|
| `LinuxDo 增强阅读集成AI.user.js` | 生产主文件，增强阅读 + AI 总结 | 当前唯一需要维护的功能文件 |
| `LinuxDo 增强阅读.txt` | 增强阅读独立版历史参考源码 | 不是构建产物，不会自动同步主文件 |
| `AI网页内容总结.txt` | AI 总结独立版历史参考源码 | 同上 |
| `README.md` | 用户说明、功能表、技术架构、更新日志 | 已同步至 `v1.6.60`（更新日志含 `v1.6.11`～`v1.6.60`，仓库结构主脚本版本号已更新） |
| `AGENTS.md` | Agent 工作规则 | 每次改文件后自动 `git add` / `commit` / `push`；提交信息简体中文；推送失败必须如实报告 |
| `AGENT_HANDOFF.md` | 本文档 | 架构与开发交接 |
| `.zcode/plans/plan-sess_10e81cc9-...md` | 早期「AI 总结全量抓取评论方案」计划稿 | **已从 Git 索引移除并加入 `.gitignore`**（保留本地文件），仅作历史记录，勿当规范 |
| `.gitignore` | 仓库忽略规则 | 忽略 `.zcode/` 本地临时目录 |

除非用户明确要求同步独立版，否则不要改两个 `.txt`。

---

## 3. 安装与运行

脚本头关键配置：

```js
// @match        https://linux.do/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM.xmlHttpRequest
// @connect      *
// @require      https://cdnjs.cloudflare.com/ajax/libs/markdown-it/13.0.1/markdown-it.min.js
// @run-at       document-idle
```

- `BASE = location.origin`，脚本依赖当前站点 origin；生产目标只有 `https://linux.do/*`。
- 通过 Tampermonkey / Violentmonkey 加载；更新脚本后必须刷新 LinuxDo 页面。

安装 / 更新地址：

```text
https://raw.githubusercontent.com/xxf1113/LinuxDo-lens/main/LinuxDo%20%E5%A2%9E%E5%BC%BA%E9%98%85%E8%AF%BB%E9%9B%86%E6%88%90AI.user.js
```

---

## 4. 代码结构

主文件由两个大 IIFE 组成：

1. **增强阅读模块**（约 18–3451 行）：样式、弹窗 UI、数据加载、渲染、交互、已读追踪、用户名片桥接、楼层导航、上一篇/下一篇切换。
2. **AI 总结模块**（约 3453–4613 行）：配置与模板、内容提取、API 调用、Markdown 渲染、状态机与设置面板、本帖追问（`askFollowUpQuestion` / `sendFollowUp`），通过 `window.__LDP_AI__.initAISummary(overlay, ctx)` 接入阅读弹窗。

### 4.1 模块索引（v1.6.60 行号）

| 行号 | 模块 | 说明 |
|---|---|---|
| 37 | `1. 样式` | 全部弹窗、楼层、Boost、灯箱、AI 面板 CSS；含 `.ldp-aurora` 极光带（64 起）、骨架屏 `.ldp-sk*`（112 起）、`.ldp-ai-qa-*` 追问栏（465 起，481 为 Grid 抽屉） |
| 407 | `AI 总结面板` 样式 | `.ldp-ai-overlay`、`.ldp-ai-footer`（520 起，控件 30px 对齐）、`.ldp-ai-toast`（567 起） |
| 589 | AI 设置弹窗样式 | `.ldp-ai-set-overlay`（590，z-index 2147483500） |
| 632 | 原生名片层级提升 CSS | `body.ldp-open` 下把 `#user-card` / `.fk-d-menu[data-identifier="usercard"]` 提到 2147483520，cloak 到 2147483510 |
| 645 | `applySavedFontSize` | 读取 `LDP_FONT_SIZE`（12–24），写入 `--ldp-font-size`（`ICONS` 在 653） |
| 662 | `2. 工具函数` | `esc`（663）、`escAttr`（665）、`getUserProfileUrl`（667）、`renderAvatarHtml`（672） |
| 684 | `2.7 原生用户名片桥接` | 重点模块，见第 6 节 |
| 846 | `fmtTime` / `fetchJSON` / `apiSend` / `ensureMe` | 通用请求与站点会话（864 / 874 / 906） |
| 924 | `2.5 嵌套树 API 封装` | `fetchNestedTree`（931）、`fetchAllTopicPosts`（944）、`fetchNestedChildren`（984）、`fetchAllNestedChildren`、`indexTree`（1024）、`indexPostsByNumber`（1034）、`likeInfo`（1044） |
| 1049 | `2.5 通知链接解析` | `parseTopicHref`（1058） |
| 1069 | `2.6 Boosts 气泡渲染辅助` | `renderBoosts`（1070） |
| 1085 | `3. 单图灯箱` | `openLightbox`（1086）、`resolveOriginalSrc`、`activateVideoPlaceholder` |
| 1144 | `4. 已读追踪器` | `createReadTracker`（1145） |
| 1241 | `6. 树形递归渲染` | `renderNestedTree`（1249）、`renderLoadMoreButton`（1282） |
| 1293 | `7. 楼层归位（扁平流降级用）` | `attachPost`（1294） |
| 1326 | `7. 渲染单条` | `renderPost`（1334），主楼 / 评论 / 楼中楼共用 |
| 1426 | `7.1 公式渲染（KaTeX）` | `loadAsset`、`loadKatex`（1463）、`renderMath`（1489） |
| 1523 | `8. 回复框` | `ensureReplyBox`（1524） |
| 1539 | `图片粘贴上传` | `uploadImage`（1540）、`insertAtCursor`、`bindPasteEvent`（1557） |
| 1593 | `9. 加载剩余子回复` | `loadAllChildren`（1601） |
| 1673 | `9. 楼层归位辅助` | `reflowPending`（1679） |
| 1695 | `10. 事件委托` | `bindActions`（1696） |
| 1941 | `12. 收藏` | `bindBookmark`（1942）、`bindFooterLike`（1981）、`updateCommentsHeader`（2015） |
| 2021 | `13. 定位` | `waitForScrollEnd`（2022）、`resolveTargetPostNumber`（2045）、`fetchPostForLocate`（2061）、`ensurePostPlacement`（2074）、`expandTargetAncestorChain`（2099）、`locatePost`（2135）、`createFloorNavigator`（2180） |
| 2385 | `SKELETON_HTML` | 层次楼中楼骨架屏模板 |
| 2432 | `14. 弹窗主体` | `openModal`（2447），生命周期、骨架屏、极光带、底栏、AI 面板挂载、双向懒加载；`hideLoadingUI`（2585）、`navigateTopic`（2632）、`collectTopicNavList`（3395）、`onKeydown` |
| 3416 | `15. 拦截标题/通知点击` | 列表页/搜索/通知入口，收集导航上下文 `navCtx` |
| 3453 | AI 模块开始 | `PROMPT_TEMPLATES`（3468）、`LEGACY_DEFAULT_PROMPT`（3482）、`AI_DEFAULT_CONFIG`（3485） |
| 3494 | `normalizePromptText` / `matchPromptTemplateTitle` | 提示词 ↔ 模板名匹配（3498） |
| 3510 | `AI_BASE_URL` / `AI_SP` | 内置 AI 端点（3510）与压缩系统提示词（3511） |
| 3514 | AI 配置管理 | `aiLoadConfig`、`aiSaveConfig`（3532）、`aiGetAllConfigs`（3540）、`aiApplyConfig`（3544）、`aiSaveConfigAs`（3551）、`aiDeleteConfig`（3557） |
| 3571 | `shouldUseBuiltinAI` / `decodeAIPrompt` | API_KEY 为空走内置 AI；`AI_SP` 经 XOR + `DecompressionStream('deflate')` 解码（3577） |
| 3603 | `aiMarkdown` / `aiTypeWriter` | `markdown-it` 渲染；打字机返回 `cancel()`（3620） |
| 3654 | `aiShowError` / 内容提取 | `aiShowError`（3654）、`getModalContent`（3659）、`htmlToText`（3691）、`buildTopicContent`（3712，单条截断 1000 字、评论总上限 150000 字） |
| 3757 | `aiRequestJSON` | 统一 `GM.xmlHttpRequest` 30 秒超时，Promise 必然 settle |
| 3815 | `summarizeTopic` | 纯异步，只返回总结文本，不写 DOM |
| 3860 | 本帖追问 | `QA_SYSTEM_PROMPT`（3860）、`askFollowUpQuestion`（3862） |
| 3935 | `estimateTokens` / `formatTokenCount` | Token 估算与格式化（3935 / 3946） |
| 3955 | `initAISummary` | 每弹窗独立状态机、底栏按钮、轻提示胶囊、追问抽屉；内含 `setQaBarOpen`（3969）、`startSummarize`（4102）、`sendFollowUp`（4215）、`cleanup`（4291）、`showSettingsDialog`（4387） |
| 4612 | `window.__LDP_AI__` | 阅读模块调用 AI 模块的桥 |

行号会随改动漂移，优先用函数名 / 注释锚点搜索。

### 4.2 关键函数

| 函数 | 行号 | 作用 |
|---|---:|---|
| `esc` / `escAttr` | 663 / 665 | HTML 转义 / 属性转义 |
| `getUserProfileUrl` | 667 | 构造 `/u/<username>`，过滤空用户名和「未知」 |
| `renderAvatarHtml` | 672 | 统一生成头像 `<a data-user-card>` + `<img>` |
| `getUserCardEl` | 692 | 探测当前可见的原生名片 |
| `cleanupUserCardProxy` | 708 | 清理代理锚点与定时器 |
| `closeUserCard` | 718 | 关闭原生名片并清理代理 |
| `tryTriggerUserCardOnHost` | 739 | 在指定宿主容器派发代理点击 |
| `openNativeUserCard` | 795 | 多容器探测、兜底新标签页、3 秒后检查 |
| `fetchNestedTree` | 931 | `GET /n/-/{topicId}.json?sort=old` |
| `fetchAllTopicPosts` | 944 | AI 总结全量抓取（`/t/{id}.json` + `post_ids[]` 分批补拉，最多 3 并发） |
| `fetchAllNestedChildren` | 994 | 分页拉取某楼全部直接子回复 |
| `parseTopicHref` | 1058 | 解析 topicId 与 targetPostNumber |
| `renderBoosts` | 1070 | Boost 气泡头像与内容 |
| `openLightbox` | 1086 | 原图灯箱 |
| `createReadTracker` | 1145 | IntersectionObserver + timings 上报 |
| `renderNestedTree` | 1249 | 递归渲染楼中楼 |
| `renderPost` | 1334 | 单楼层 HTML（已删除占位也在内） |
| `bindActions` | 1696 | 弹窗内点击事件委托总入口 |
| `createFloorNavigator` | 2180 | 右侧竖排楼层导航胶囊 |
| `openModal` | 2447 | 阅读弹窗生命周期、Esc 优先级、关闭清理 |
| `hideLoadingUI` | 2585 | 统一移除极光带 + 骨架屏（`immediate` 直接移除） |
| `navigateTopic` | 2632 | 列表页上一篇 / 下一篇切换 |
| `collectTopicNavList` | 3395 | 从当前列表页收集同页帖子顺序 |
| `askFollowUpQuestion` | 3862 | 本帖上下文追问（携带总结与历史问答） |
| `initAISummary` | 3955 | AI 面板、状态机、缓存、设置弹窗 |
| `setQaBarOpen` | 3969 | 追问输入栏抽屉开合（`is-open` + `aria-hidden`） |
| `startSummarize` | 4102 | 后台总结主流程（内部函数） |
| `sendFollowUp` | 4215 | 发送追问并流式渲染回答 |
| `cleanup` | 4291 | 弹窗关闭清理（`overlay.ldpAiCleanup`） |
| `showSettingsDialog` | 4387 | AI 设置弹窗（配置管理、字体大小、模板） |

---

## 5. 阅读弹窗数据流

### 5.1 入口

`15. 拦截标题/通知点击` 在 `document` capture 阶段监听：

- `a.title`
- `a.raw-topic-link`
- `a.search-link`
- `a.search-result-topic`
- 菜单/搜索区域内的 `a[href*="/t/"]`

流程：

1. `parseTopicHref()` 解析 topicId 和 targetPostNumber。
2. 通知面板内带楼层号 → `openModal(topicId, N)`（场景 C：直达第 N 楼）。
3. 列表页/搜索页标题 → `openModal(topicId, 0)`（场景 A/B：自动判断是否已读跳未读）。

### 5.2 正常阅读（嵌套树）

1. `fetchNestedTree(topicId, 0)` 获取 `op_post`、`roots`、`topic`、`has_more_roots`。
2. 建立 `idToPost` / `ctx.nodeMap` / `ctx.postMap` 混合索引（`indexTree` / `indexPostsByNumber`）。
3. `renderPost(opPost)` 渲染主楼，`renderNestedTree(roots)` 递归渲染评论。
4. `bindActions(modal, ctx)` 绑定楼层交互；`tracker.start()` 启动已读追踪。
5. `initAISummary(overlay, ctx)` 初始化 AI 底栏与面板。

### 5.3 通知定位 / 已读跳未读（扁平流）

1. `targetPostNumber === 0` 时先请求 `/t/{id}.json?track_visit=true&forceLoad=true` 取 `last_read_post_number`，有未读则改成 `lastRead + 1`。
2. 需要定位时请求 `/t/{id}.json?post_number=N`，`resolveTargetPostNumber()` 处理不可见楼层，加载窗口帖子并渲染主楼。
3. `anchorData.post_stream.posts` 逐条 `attachPost()` 构建楼中楼关系。
4. `locatePost()` → `expandTargetAncestorChain()` 递归展开祖先链 → 高亮目标楼层。
5. 定位完成后才解除 `isAnchoring` 锁，开放双向懒加载。

### 5.4 双向懒加载

- 底部 sentinel（`IntersectionObserver`）+ 滚动兜底触发 `loadDown()`；顶部 sentinel 触发 `loadUp()`，按 `PAGE_SIZE=20` 从 `streamFull` 分批补拉。
- `loadUp` 会记录 `scrollHeight` / `scrollTop` 并在插入前保持视觉位置。
- 到底/到顶显示 `.ldp-bottom-tip` / `.ldp-top-tip`。

### 5.5 已读追踪

- `IntersectionObserver`（root 为 `.ldp-body`，threshold `[0, 0.5, 1]`），可见比例 ≥ 0.5 计入 `visible`。
- 每秒 tick 累计 `dwell`（仅 `document.visibilityState === 'visible'` 时）。
- 每 5 秒 flush：只上报累计 ≥ 1500ms 且相对上次有增量的楼层，`POST /topics/timings` 带 `X-SILENCE-LOGGER: true`；成功后给楼层加 `.ldp-read`；失败则回滚 `reported`。
- 关闭弹窗时 `tracker.stop()` 做最后一次 tick + flush。

---

## 6. 原生用户名片桥接

### 6.1 目标

点击弹窗内头像（主楼 / 评论 / 楼中楼 / 新回复 / Boost 气泡），弹出与 LinuxDo 原生一致的用户名片，包含状态、徽章、点数、作品集、关注等插件内容；不手写卡片。

### 6.2 实现方式

1. `renderAvatarHtml()` 生成：

```html
<a class="ldp-avatar-link"
   href="https://linux.do/u/<username>"
   data-user-card="<username>"
   title="查看 @<username> 的名片">…<img></a>
```

   `username` 为空或 `未知` 时降级为普通 `<img>`（不发链接）。

2. `bindActions` 最先匹配头像链接：

```js
const avatarLink = e.target.closest(
  'a.ldp-avatar-link[data-user-card], a.ldp-b-avatar-link[data-user-card]');
```

3. 普通左键：`preventDefault()` → `stopPropagation()` → `openNativeUserCard(username, avatarLink)`。
4. `Ctrl/Cmd/Shift/Alt` 或非左键直接 return，保留浏览器新标签页行为。
5. `openNativeUserCard` 顺序探测宿主：`#main-outlet` → `.modal-container` → `#d-menu-portals`（去重）。
6. 每个宿主内创建固定定位、透明、`pointer-events:none` 的代理 `<a data-user-card>`，坐标与头像 rect 对齐，并对宿主 `transform` 造成的偏移做一次校正。
7. 向代理派发合成 `click`（`bubbles: true, cancelable: true, button: 0`），让 Discourse 原生名片处理器接管。
8. 打开后用 CSS 提升到阅读弹窗之上（`body.ldp-open` 规则见 4.1）。

### 6.3 绝对不能破坏的约束

#### A. 不能传 `view: window`

油猴沙箱下 `window` 可能是 Proxy，`new MouseEvent('click', { view: window })` 会同步抛：

```text
TypeError: Failed to construct 'MouseEvent':
Failed to read the 'view' property from 'UIEventInit':
Failed to convert value to 'Window'.
```

因为 `bindActions` 是 `async`，异常会变成未捕获的 Promise rejection，表现为「点击头像完全无反应」。当前代码已移除所有 `view: window`，**不要加回去**。

#### B. 不能在原生处理器之前 `preventDefault()`

Discourse 原生名片处理器会检查 `event.defaultPrevented`。当前策略：

- 不提前阻止。
- 在 `window` 冒泡末端兜底：事件到达 `window` 且未 `defaultPrevented` → 说明原生未接管，阻止页面跳转；`reachedWindow` 为 false → 原生已 `stopPropagation`，视为接管；到达 `window` 但已 `defaultPrevented` → 也视为接管。

#### C. 容器探测依赖事件传播（真机验证结论）

- `#main-outlet` / `#d-menu-portals` 内代理点击可唤起名片，事件不会冒泡到 `window`。
- `body` 内代理点击不会唤起名片，事件会到达 `window`。
- 不要在代理锚点上加 target 阶段的 `preventDefault` 监听器。

#### D. 切换头像

不需要先派发假 `Escape` / `pointerdown` 关旧名片。`openNativeUserCard` 开头会 `cleanupUserCardProxy()`，再向新头像代理派发点击；`ucLastTriggerEl === triggerEl && isUserCardOpen()` 时则视为再次点击同一头像，直接关闭。

#### E. 代理清理竞态

`pointerdown` 的 450ms 清理定时器必须保存当时的代理引用再比对：

```js
const anchorAtDown = ucProxyAnchor;
if (!anchorAtDown) return;
setTimeout(() => {
  if (ucProxyAnchor === anchorAtDown && !isUserCardOpen()) cleanupUserCardProxy();
}, 450);
```

### 6.4 未接管兜底

三个宿主都未接管时，`window.open(profileUrl, '_blank', 'noopener,noreferrer')`，避免静默无反应。打开后 3 秒仍未检测到名片会 `console.warn` 并清理代理（非破坏性）。

### 6.5 名片生命周期

- `body.ldp-open`：阅读弹窗打开时添加。
- `closeUserCard()`：先点 cloak，仍在则派发 `keyup Escape`，再不行派发 `pointerdown`，最后清理代理。
- 弹窗 `close()` 先 `closeUserCard()`。
- 点击遮罩层：`window` capture 阶段 `pointerdown` 记录 `ucCardOpenAtPointerDown`；若当时名片开着，点击遮罩只关名片不关阅读弹窗。
- `.ldp-body` 滚动时关闭名片。
- `Esc` 顺序见 6.6。

### 6.6 Esc 与名片内链接

`onEsc`（2275）优先级：

1. 若存在 `.ldp-lightbox` 或 `.ldp-ai-set-overlay` → 直接 return（它们自己处理 Esc）。
2. 原生名片开着 → 关名片，不关弹窗。
3. AI 总结面板开着 → 只把 `.ldp-ai-overlay` 设为 hidden，不关弹窗。
4. 否则 `close()` 关闭阅读弹窗。

名片内链接（在 `15. 拦截标题` 之前处理）：

- 用户名、大头像、徽章、作品集等 `http/https` 链接：阻止 Ember SPA 跳转，`window.open(url, '_blank', 'noopener,noreferrer')`，关名片，保留阅读弹窗。
- `.compose-pm` / `.chat-direct-message-btn`：下一 tick 关闭阅读弹窗，避免底部编辑器被遮罩挡住。

---

## 7. Boost 输入框 Enter 发送（v1.6.13 新增）

`bindActions` 末尾（1697）在 `modal` 上挂 `keydown` 委托：

```js
modal.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
  const input = e.target.closest('.ldp-boost-input');
  if (!input) return;
  e.preventDefault();
  const wrap = input.closest('.ldp-boost-input-wrap');
  const submit = wrap && wrap.querySelector('.ldp-boost-submit');
  if (submit && !submit.disabled) submit.click();
});
```

- 只匹配 `.ldp-boost-input`，不影响回复框 textarea（回复框换行仍正常）。
- 中文输入法组字中的 Enter（`isComposing` / `keyCode === 229`）不触发。
- 复用 `.ldp-boost-submit` 的点击逻辑，不复制发送代码。

---

## 8. AI 总结模块

### 8.1 配置与存储

GM 存储键：

| 键 | 内容 |
|---|---|
| `saved_configs` | 多套配置对象 `{ 配置名: { API_URL, API_KEY, MODEL, MAX_TOKENS, PROMPT } }` |
| `CURRENT_CONFIG_NAME` | 当前配置名 |
| `LDP_FONT_SIZE` | 字体大小 12–24，默认 16（独立于 AI 配置） |

默认配置：

```js
const AI_DEFAULT_CONFIG = {
  API_URL: 'https://api.deepseek.com',
  API_KEY: '',
  MAX_TOKENS: 5000,
  PROMPT: PROMPT_TEMPLATES[0].content,   // 即「主贴+评论总结」
  MODEL: 'deepseek-v4-flash'
};
```

### 8.2 预设提示词模板与回显（v1.6.12）

- `PROMPT_TEMPLATES`（2972）共 10 个：主贴+评论总结、简短概括、通用总结、学术论文总结、新闻事件总结、时间轴梳理、观点对比、深度分析、表格化总结、要点清单。
- `LEGACY_DEFAULT_PROMPT`（2986）：旧版单行默认提示词，仅用于兼容老用户已保存的 `GM_setValue`。
- `normalizePromptText()`：`String(text || '').replace(/\r\n/g, '\n').trim()`。
- `matchPromptTemplateTitle(promptText)`：
  - 空值或等于 `LEGACY_DEFAULT_PROMPT` → 返回 `PROMPT_TEMPLATES[0].title`（主贴+评论总结）。
  - 与任一模板 `content` 归一化后相等 → 返回该模板标题。
  - 否则返回 `''`（自定义）。
- `syncPromptSelect()`（3345，在 `initAISummary` 内）：
  - 只有 `matchPromptTemplateTitle` 返回空串时才在选项顶部插入 `<option value="">自定义提示词</option>`。
  - 其余只列 10 个预设项，并 `select.value = matchedTitle`。
  - 调用时机：`initAISummary` 初始化时；底栏 `change` 事件保存后；设置弹窗保存、切换配置、新建/删除配置后。
- 设置弹窗内 `#ldp-ai-template-select` 同样以 `matchPromptTemplateTitle(...) || ''` 回显，占位项文案为「自定义提示词」。
- 弹窗 HTML 模板里的静态 `--当前提示词--` 占位已移除，下拉框初始为空、由 `syncPromptSelect()` 填充，避免闪烁旧文案。

### 8.3 内置 AI 与自定义 AI

- `API_KEY` 为空 → 内置 AI：`POST https://page-ag-testing-ohftxirgbn.cn-shanghai.fcapp.run/v1/chat/completions`，`model: 'qwen3.5-flash'`，system 为 `decodeAIPrompt()` 解出的系统提示词，user 为 `<final_system_prompt>{PROMPT}</final_system_prompt><target_content>{content}</target_content>`。
- 非空 → 自定义 OpenAI 兼容 API：`API_URL` 去掉末尾 `/` 后自动补 `/chat/completions`；`Authorization: Bearer <API_KEY>`；带 `max_tokens`、`temperature: 0.7`、`stream: false`。
- 请求统一走 `aiRequestJSON(url, headers, payload)`（3231）：30 秒超时保护 + `GM.xmlHttpRequest` 的 `ontimeout`/`onerror`，`settled` 标记保证 Promise 只 settle 一次；非 2xx 会尽量解析 `error.message`。
- `AI_SP` 是一段长度 **5380** 的编码串（XOR + deflate 压缩的系统提示词）。历史事故：复制时丢失 2 个字符导致内置 AI 全部「请求超时」。**不要格式化、换行、截断 `AI_SP`**，也不要用会改写长字符串的自动格式化工具。改动前后用长度校验（见第 10 节）。

### 8.4 内容提取与 summarizeTopic

- `buildTopicContent(ctx, onProgress)`（3186）：`ctx.fetchAllTopicPosts` 拉全量帖子 → 跳过已删除/无作者帖子 → `htmlToText`（图片降级为 `[图片]`）→ 单条截断 1000 字 → 评论总长上限 150000 字 → 拼成「标题 / 【主贴内容】 / 【评论区内容】」。
- `summarizeTopic(content, config)`（3270）：纯异步，只返回总结字符串，不写 DOM、不碰全局文本，方便调用方用 `runToken` 判断过期。
- `getModalContent(overlay)`（3140）：全量抓取失败时的降级，从当前弹窗 DOM 读标题/主贴/已加载评论。

### 8.5 后台静默生成状态机（v1.6.11）

`initAISummary` 为每个弹窗创建独立闭包状态：

| 变量 | 含义 |
|---|---|
| `state` | `'idle' \| 'loading' \| 'done' \| 'error'` |
| `summaryText` | 当前弹窗缓存的总结原文（复制用） |
| `hasUnread` | 后台完成/失败后用户还没看过 |
| `stageText` | loading 时底栏按钮文案：`获取评论…` / `抓取 x/y…` / `总结中…` |
| `runToken` | 请求序号，忽略过期回调 |
| `cancelTypeWriter` | 当前打字机动画的取消函数 |
| `toastTimer` / `toastHideTimer` | 轻提示胶囊定时器 |

底栏按钮 `.ldp-f-aisummary` 点击分发：

- `idle` → `startSummarize({ openPanel: false })`：**不弹 `.ldp-ai-overlay`**，正文保持可读。
- `loading` → 面板隐藏则 `showPanel()`，已显示则 `hidePanel()`（收起不中断请求）。
- `done` / `error` → `showPanel()`，直接展示缓存或错误。

按钮 UI（`updateButtonUI`）：

- `is-loading`：14px 旋转圆环 + `stageText`，`title = AI 正在后台总结，点击可查看进度`。
- `is-done`：sparkles 图标 + `查看总结` + 未读时绿点 `.ldp-ai-dot`。
- `is-error`：sparkles 图标 + `总结失败` + 未读时红点。
- `idle`：恢复初始 HTML。
- 同时把 `aiClose.title` 在 loading 时改为「收起到后台（继续生成）」，否则「关闭」。

`startSummarize` 流程：

1. `state === 'loading'` 直接 return；`myToken = ++runToken`；取消旧打字机动画；`state='loading'`、`hasUnread=false`、`summaryText=''`。
2. `hideToast()`、`updateButtonUI()`、`renderLoadingInPanel('正在获取全部评论...')`。
3. 仅当 `options.openPanel === true`（面板内「重新总结」）才 `showPanel()`。
4. `buildTopicContent` 进度回调更新 `stageText` / 按钮 / 面板 loading 文案；回调用 `myToken !== runToken || !overlay.isConnected` 守卫。
5. 空内容 → error 态。
6. `summarizeTopic(content, config)` 成功且 token 未过期：
   - `state='done'`、`summaryText=summary`、`aiTitleEl` 写入 Token 统计。
   - 面板隐藏：直接 `aiContent.innerHTML = aiMarkdown.render(summary)`，`hasUnread=true`，按钮变「查看总结 + 绿点」，弹 toast「AI 总结已完成 · 点击查看」。
   - 面板打开：`hasUnread=false`，`cancelTypeWriter = aiTypeWriter(aiContent, summary, 30, 5)`。
7. 失败且 token 未过期：`state='error'`、`aiShowError(aiContent, …)`；面板隐藏时 `hasUnread=true` 并弹错误 toast。

轻提示胶囊 `.ldp-ai-toast`（位于 `.ldp-modal` 内、`.ldp-slider` 之后）：

- CSS：`position:absolute; right:24px; bottom:64px; z-index:15`，`.ldp-ai-toast[hidden]{display:none}`，`.show` 时淡入。
- 仅当面板隐藏且 `overlay.isConnected` 时显示；4 秒后自动淡出（`hideToast` 先移除 `.show`，220ms 后置 `hidden`）；`mouseenter` 暂停计时，`mouseleave` 1.8 秒后淡出；点击胶囊 `hideToast()` + `showPanel()`。
- 文案：`AI 总结已完成 · 点击查看` / `AI 总结失败 · 点击查看`。

清理：`initAISummary` 末尾把 `cleanup()` 挂到 `overlay.ldpAiCleanup`；`openModal` 的 `close()` 会调用它：`runToken++`、清两个 toast 定时器、取消打字机、移除 `.show`。这样关闭弹窗或切换帖子后，迟到的请求回调不会写 UI 或弹提示。

### 8.6 AI 面板样式要点（v1.6.12）

- `.ldp-ai-footer` 内「总结风格：」标签、`select`、「重新总结」、「复制」全部 `height:30px; min-height:0; margin:0; box-sizing:border-box; line-height:1`，显式覆盖 Discourse 全局表单样式。
- `select` 用 `appearance:none` + 内嵌 SVG 细箭头（`right 8px center`，`padding:0 26px 0 10px`）；按钮降噪为 1px 细边框 + 语义变量，悬停加深边框。
- 字体大小设置（12–24px 滑块）写入 `--ldp-font-size`，阅读正文与 AI 总结共用（`.ldp-modal{font-size:var(--ldp-font-size,16px)}`）。

### 8.7 AI 设置弹窗（3565）

- 配置管理：`#ldp-ai-config-select` + 新建 / 删除。
- 字体大小：`#ldp-ai-font-size` 滑块（即时生效并保存 `LDP_FONT_SIZE`）。
- API URL（无需 `/chat/completions` 后缀）、API Key（留空用内置 AI；显示为 ●，聚焦时清空并在 blur 恢复）、模型、最大 Token 数、总结提示词 textarea。
- 预设提示词下拉：占位「自定义提示词」+ 10 个模板；选择模板只填充 textarea，点「保存」才写配置。
- 保存 / 关闭 / 点遮罩关闭；Esc 独立监听 `document` 关闭设置弹窗。

---

## 9. z-index 与层级

| 层 | z-index |
|---|---:|
| 阅读弹窗 `.ldp-overlay` | `2147483000` |
| AI 设置弹窗 `.ldp-ai-set-overlay` | `2147483500` |
| 原生名片 cloak（`body.ldp-open .card-cloak.--visible`） | `2147483510` |
| 原生名片（`body.ldp-open #user-card` / `.user-card` / `.fk-d-menu[data-identifier="usercard"]` 等） | `2147483520` |
| 图片灯箱 `.ldp-lightbox` | `2147483600` |

`.ldp-modal` 内部相对层级：`.ldp-ai-toast` 15、`.ldp-slider` 8、`.ldp-loadmask` 5、`.ldp-ai-overlay` 20（`position:absolute; inset:0`）。

名片 CSS 覆盖的 selector：

- `body.ldp-open #d-menu-portals:has([data-identifier="usercard"])`
- `body.ldp-open .fk-d-menu[data-identifier="usercard"]`
- `body.ldp-open .fk-d-menu-modal[data-identifier="usercard"]`
- `body.ldp-open #user-card`
- `body.ldp-open .user-card`

`#user-card` / `.user-card` 宽泛规则只改 z-index；页面内隐藏的 `#user-card` 占位节点高度为 0，不会被误显示。

---

## 10. 测试与验证

### 10.1 最低要求

每次修改主文件后至少执行：

```powershell
cd "D:\APP\LinuxDo增强阅读+AI总结"
node --check "LinuxDo 增强阅读集成AI.user.js"
```

`AI_SP` 长度校验（当前应为 `5380`）：

```powershell
node -e "const s=require('fs').readFileSync('LinuxDo 增强阅读集成AI.user.js','utf8'); const m=s.match(/const AI_SP = '([^']+)'/); console.log(m[1].length)"
```

当前基线：`node --check` 通过、`@version 1.6.60`、`AI_SP` 5380、总行数 4614。

### 10.2 外部模拟测试（不在仓库内）

目录：`D:\APP\Codex Desktop\TG帖子总结\ldp-preview\`

| 文件 | 作用 | 最近结果（v1.6.60） |
|---|---|---|
| `usercard-harness.cjs` | 生成 `usercard-harness.html`：注入真实用户脚本 + mock 原生名片卡 | 生成成功 |
| `usercard-harness.html` | 阅读弹窗 + 原生名片全套模拟回归 | **15 PASS / 0 FAIL** |
| `ai-bg-harness.html` | AI 总结后台静默生成、按钮状态、toast、缓存、模板回显、底栏对齐（43 项断言，内联 GM_* stub，通过 `file://` 加载主脚本） | **43 PASS / 0 FAIL** |
| `ai-bg-preview.cjs` | 抽取主脚本 `<style>` 生成 `ai-bg-light.html` / `ai-bg-dark.html`（含模拟 Discourse 表单样式干扰） | 生成成功 |
| `ai-preview.cjs` | 生成 `ai-light.html` / `ai-dark.html`（AI 面板旧预览） | — |
| `make-preview.cjs` | 生成阅读器 `light.html` / `dark.html` 预览 | — |
| `debug-full.cjs` | 真实 Discourse Meta 端到端打开阅读器并点头像 | 需 Playwright + 代理 |
| `debug-interactions.cjs` | Esc / 外部点击 / 滚动 / 名片链接 | 同上 |
| `debug-propagation.cjs` | 各宿主的事件冒泡行为 | 同上 |
| `debug-switch.cjs` | 直接切换不同用户名片 | 同上 |
| `debug-prevent.cjs` | 复现 `defaultPrevented` 导致名片不打开 | 同上 |
| `debug-usercard.cjs` | Meta 上原生名片调试 | 同上 |

`usercard-harness` 命令（PowerShell）：

```powershell
cd "D:\APP\Codex Desktop\TG帖子总结"
node ldp-preview\usercard-harness.cjs
& "C:\Users\Administrator\AppData\Local\ms-playwright\chromium_headless_shell-1259\chrome-headless-shell-win64\chrome-headless-shell.exe" `
  --headless --disable-gpu --no-sandbox --virtual-time-budget=25000 `
  --dump-dom "file:///D:/APP/Codex%20Desktop/TG%E5%B8%96%E5%AD%90%E6%80%BB%E7%BB%93/ldp-preview/usercard-harness.html"
```

从 `<pre id="results">` 读取 `PASS` / `FAIL`。

`ai-bg-harness` 命令（需要 `--allow-file-access-from-files`，因为 `ai-bg-harness.html` 用 `<script src="file:///D:/APP/LinuxDo...user.js">` 加载主脚本）：

```powershell
& "C:\Users\Administrator\AppData\Local\ms-playwright\chromium_headless_shell-1259\chrome-headless-shell-win64\chrome-headless-shell.exe" `
  --headless --disable-gpu --no-sandbox --allow-file-access-from-files --virtual-time-budget=25000 `
  --dump-dom "file:///D:/APP/Codex%20Desktop/TG%E5%B8%96%E5%AD%90%E6%80%BB%E7%BB%93/ldp-preview/ai-bg-harness.html"
```

输出里以 `PASS |` / `FAIL |` 开头的行即结果。

`usercard-harness` 当前覆盖：头像链接结构、data-user-card、点击打开名片、`body.ldp-open`、名片 z-index、Esc 只关名片、滚动只关名片、遮罩点击只关名片、名片链接新标签页、名片链接保留阅读器、私信关闭阅读器、关闭后无代理残留、无原生名片残留、Ctrl+点击不拦截、兜底打开主页、无页面错误。

`ai-bg-harness` 当前覆盖：点击底栏不弹面板、loading 态与文案、后台完成 done 态、未读圆点、面板保持隐藏、终稿直出、toast 出现/文案、点击展开面板与清理圆点、关闭按钮、缓存秒开不重复请求、重新总结才再请求、收起面板仍能完成、失败态与后台失败胶囊、默认回显「主贴+评论总结」、旧版默认提示词兼容、预设模板保存后回显、自定义提示词显示/移除自定义项、设置内模板下拉同步、底栏控件高度 30px 且垂直中心对齐（注入 `select{height:32px}` / `button{margin-bottom:4px}` 干扰后仍通过）、清理后过期回调不写 UI。

### 10.3 真实 Discourse 测试

LinuxDo 的 `/n/-/` 嵌套 API 不在 Discourse Meta 提供，测试时用 Playwright `page.route()` 伪造 `**/n/-/<topicId>.json*`，返回：

```json
{
  "roots": [],
  "op_post": { "...": "..." },
  "topic": { "id": 1, "title": "...", "posts_count": 1 },
  "has_more_roots": false,
  "page": 0
}
```

Playwright 来自 Codex 运行时：

```text
C:\Program Files\WindowsApps\OpenAI.CodexPrimaryRuntime.v26-1213-1200-0_26.1213.1200.0_x64__3k8sg7r9htsxt\dependencies\node\node_modules\playwright
```

浏览器：`C:/Users/Administrator/.agent-browser/browsers/chrome-152.0.7977.64/chrome.exe`  
本机代理：`http://127.0.0.1:7890`

### 10.4 LinuxDo 自动化限制

- `https://linux.do` 在 headless Chrome 下会触发 Cloudflare 真人验证。
- 自动化失败不代表脚本失败。
- 最终发布前建议在真实登录态浏览器手动回归。

### 10.5 手动验收清单

1. 更新脚本后刷新 LinuxDo。
2. 点击主楼 / 评论 / 楼中楼 / Boost 头像：名片出现在头像旁，层级高于阅读弹窗；名片中的状态、徽章、作品集等插件内容完整。
3. `Esc` 一次只关名片；再次按：若 AI 面板开着只收面板；再按才关阅读弹窗。
4. 点击遮罩、滚动阅读区只关名片。
5. 点击名片内用户名/大头像/徽章：新标签页打开；点私信/聊天：收起阅读弹窗。
6. 切换点击另一个头像直接切到新名片；关闭阅读弹窗后无 `.ldp-uc-proxy`、无 `body.ldp-open` 残留。
7. Boost 输入框：输入文字按 Enter 直接发送；输入法组字时按 Enter 不误发送；回复框 Enter 仍换行。
8. AI 总结：首次点击底栏「AI总结」不弹遮罩；按钮依次显示抓取进度 / 总结中；后台完成后显示「查看总结 + 绿点」并浮出 4 秒胶囊；点胶囊或按钮秒开缓存；收起再开不再请求；只有「重新总结」重新请求。
9. AI 底栏：「总结风格：」、下拉框、重新总结、复制在真实 Discourse 主题下高低齐平（30px）、亮/暗模式对比度正常；默认回显「主贴+评论总结」，切换模板后新开帖子仍准确回显，手写自定义提示词后显示「自定义提示词」。
10. 生成中关闭弹窗或切换帖子：不再出现过期提示胶囊，不影响新帖子的总结状态。

---

## 11. Git 工作流

`AGENTS.md` 要求：

1. 每次修改文件后：

```powershell
git add <修改文件>
git commit -m "<简体中文描述>"
git push
```

2. 推送失败必须如实报告，不得假装成功。
3. 所有回复使用简体中文。

提交信息风格沿用仓库现有：`功能: ...`、`修复: ...`、`UI: ...`、`文档: ...`。

当前状态：见「最近提交」表首行，`main` 与 `origin/main` 保持一致。

---

## 12. 最近提交

| 提交 | 日期 | 内容 |
|---|---|---|
| `v1.6.60` | 2026-12-29 | 发布版本：版本号升至 `1.6.60`，汇总 `v1.6.50` 之后的加载态极光带与层次骨架屏、列表页上一篇/下一篇导航、本帖上下文 AI 追问、追问栏底栏按钮与 Grid 抽屉动画、顶栏无框纯图标按钮，README / 交接文档同步，GitHub Release 附带 `.user.js` 安装包 |
| `c838692` | 2026-12-29 | UI: 阅读弹窗顶栏按钮升级为无框纯图标 + 竖线分隔 |
| `59682bb` | 2026-12-29 | UI: 追问输入栏改为 Grid 抽屉滑出与微上浮淡入动画 |
| `2534d35` | 2026-12-29 | UI: 追问栏改为底栏按钮折叠切换，修正追问输入框与发送按钮对齐 |
| `8954ef8` | 2026-12-29 | 功能: 列表页上一篇/下一篇无缝切换，AI 总结支持本帖上下文追问 |
| `1a87ec5` | 2026-12-29 | UI: 加载态升级为顶部流动极光微光带与层次楼中楼骨架屏 |
| `v1.6.50` | 2026-12-29 | 发布版本：版本号升至 `1.6.50`，新增阅读弹窗打开 / 关闭微缩放淡入淡出动画与 `close(options)` 防重入，README / 交接文档同步，GitHub Release 附带 `.user.js` 安装包 |
| `e0dec5c` | 2026-12-29 | UI: 阅读弹窗加入微缩放淡入淡出动画，关闭防重入并支持平滑退场 |
| `v1.6.40` | 2026-12-29 | 发布版本：版本号升至 `1.6.40`，汇总 6 项性能优化（楼层导航遍历与观察器过滤、打字机渲染节流、全量抓帖有界并发、正文解析去重、树渲染 Fragment、按需 KaTeX），README / 交接文档同步，GitHub Release 附带 `.user.js` 安装包 |
| `f3ca429` | 2026-12-29 | 优化: 楼层导航遍历与观察器过滤、打字机渲染节流、帖子抓取有界并发、正文解析去重、树渲染 Fragment、按需 KaTeX |
| `v1.6.30` | 2026-12-29 | 发布版本：版本号升至 `1.6.30`，汇总 `v1.6.20` 之后 `main` 上的全部修复，README / 交接文档同步，GitHub Release 附带 `.user.js` 安装包 |
| `04aed9d` | 2026-12-29 | 修复: Esc 收起 AI 面板统一走 `hidePanel()`、新建配置名 `trim()` 与 `hasOwnProperty` 查重、`populateForm` 清理 API Key 临时标记 |
| `0187b67` | 2026-12-29 | 修复: AI 复制按钮防连点卡死、打字机保护 Emoji 代理对并在收起面板时停动画落盘终稿、AI 总结宽表格支持横向滚动 |
| `6c85d85` | 2026-12-29 | 修复: apiSend 透出 Discourse 错误详情、ensureMe 失败不缓存空串并并发去重、属性位统一 escAttr |
| `b916505` | 2026-12-29 | 修复: 超长帖已读追踪与高亮判定、定位模式底栏提示与错误态、上行加载高度补偿同步、attachPost 节点映射兜底 |
| `087c90d` | 2026-12-29 | 修复: 主贴截断上限（20000 字）、flat_topic 提示与骨架屏清理、loadMoreRoots 索引、loadDown/Up 过期保护、emoji 与灯箱文本清洗 |
| `f6c9039` | 2026-12-29 | 修复: 嵌套树收藏状态、AI 链接新标签页安全打开、自定义 API 前置校验、子回复加载与 KaTeX 资源健壮性 |
| `ea26d04` | 2026-12-29 | 修复: AI Key 清空切回内置 AI、1 楼点赞状态同步、上传中拦截发送、滑块除零与 pointercancel、关闭弹窗清理 AI 设置 |
| `57fb3f6` | 2026-12-29 | 修复: 放行修饰键点击、中止 AI 请求并统一清理观察器与灯箱；新增 `.gitignore` 忽略 `.zcode/` |
| `v1.6.20` | 2026-12-29 | 发布版本：版本号升至 `1.6.20`，README / 交接文档同步，GitHub Release 附带 `.user.js` 安装包；随后 `main` 持续积累上述未发版修复 |
| `5a1f84e` | 2026-12-29 | 修复: 消除 XSS 与监听器泄漏，完善请求中止、名片交互及正文防裁切 |
| `50d88c4` | 2026-12-29 | 修复: 隐藏阅读弹窗内容区横向滚动条 |
| `8eb38c7` | 2026-12-29 | 功能: 回复框支持 Ctrl+Enter 快捷发送 |
| `88f5ce1` | 2026-12-29 | 文档: README 同步至 v1.6.13 并更新交接文档状态 |
| `a3b9f07` | 2026-12-24 | 文档: 重写交接文档至 v1.6.13 |
| `1e60f7b` | 2026-12-19 | 修复: Boost 输入框支持按 Enter 发送；`v1.6.13` |
| `2ae57b6` | 2026-12-16 | 修复: 对齐 AI 总结底栏控件并修复总结风格下拉框回显问题；`v1.6.12` |
| `95a212d` | 2026-12-16 | 功能: AI 总结支持后台静默生成、底栏状态指示与结果缓存；`v1.6.11` |
| `732ad4b` | 2026-12-15 | 文档: README 同步至 v1.6.10，补全原生名片与新版安装指南 |
| `2904203` | 2026-12-15 | 文档: 新增 Agent 交接文档 |
| `46b7734` | 2026-12-15 | 移除油猴沙箱 `view: window`；多容器探测；名片层级；代理竞态修复；`v1.6.10` |
| `3216e9e` | 2026-12-15 | 修复: 头像点击无法唤起原生名片；`v1.6.9` |
| `c7eb26d` | 2026-12-15 | 功能: 点击用户头像弹出原生名片卡并支持打开主页；`v1.6.8` |
| `55be49b` | 2026-12-14 | 功能: 支持点击用户头像在新标签页打开主页；`v1.6.7` |
| `8b0d02f` | 2026-12-11 | UI: 收窄楼层胶囊并右移，避免遮挡楼层号 |
| `dc84289` | 2026-12-11 | UI: 楼层胶囊改为竖向长条，调整轨道上下留白 |
| `98b8fa9` | 2026-12-11 | UI: 弹窗阅读器升级为现代极简风格，统一线框图标与竖排楼层胶囊 |

> **审查状态（截至 `04aed9d`）**：已完成全脚本多轮深度审查与 `node --check` 语法校验，暂未发现新的高 / 中优先级问题；后续改动仍应在真机（linux.do 登录态）复核交互后发版。

---

## 13. 已知风险与待办

1. ~~README 过期~~（已于 2026-12-29 同步）：更新日志已补 `v1.6.11`（后台静默生成 / 底栏状态 / 胶囊 / 缓存）、`v1.6.12`（底栏对齐 / 模板回显）、`v1.6.13`（Boost Enter）；「仓库结构」里主脚本版本号已更新为 `v1.6.13`，AI 总结能力表已补后台静默生成与结果缓存说明。
2. **LinuxDo 原生名片 DOM 可能随插件变化**：`getUserCardEl()` 当前匹配 `.fk-d-menu[data-identifier="usercard"], .fk-d-menu-modal[data-identifier="usercard"], #user-card.show`，并要求可见且 `rect.width > 0 && rect.height > 0`。升级后先检查真实 DOM，优先新增 selector、不要删旧 selector。
3. **兜底 `window.open` 可能被浏览器拦截**：仅在三个宿主都未接管时触发，调用发生在 click 流程内，通常允许；若浏览器判定非用户手势会被拦截。
4. **模拟测试无法完全模拟 Tampermonkey**：`ai-bg-harness` 与 `usercard-harness` 运行在页面主世界；`view: window` 沙箱异常只在真机稳定复现。
5. **`AI_SP` 长字符串脆弱**：改动前后用第 10.1 节命令校验长度（5380），不接受明显变化。
6. **两个 `.txt` 不是构建产物**：主文件更新不会同步它们，不要在未确认时批量替换。
7. **没有仓库内测试**：测试脚本在外部 `ldp-preview` 目录，未提交到仓库；长期维护可考虑搬入仓库 `tests/`，但需先与用户确认。
8. **`.zcode/plans/...` 计划稿已过时**：仅历史记录，内容与当前实现（后台状态机、模板匹配等）不一致，不要按它修改代码；该目录已从 Git 索引移除并加入 `.gitignore`，历史可从 git 记录查看。
9. **真实 LinuxDo 手动验收仍必要**：Discourse 表单样式、名片 DOM、Cloudflare 验证等只能部分模拟。

---

## 14. 下一位 Agent 快速开始

1. 阅读 `AGENTS.md`、本文件、主文件头部与第 9 节。
2. 确认 `git status -sb` 与最新提交（`main` 与 `origin/main` 同步）。
3. 用函数名 / 注释锚点搜索，不依赖固定行号。
4. 修改前先跑 `node --check`，记录 `AI_SP` 长度。
5. 涉及头像/名片时回看第 6 节：无 `view: window`、无提前 `preventDefault`、代理引用比对、z-index 未破坏。
6. 涉及 AI 时回看第 8 节：状态机四态、`runToken` 与 `overlay.isConnected` 守卫、`cleanup`、模板匹配 `normalizePromptText` / `matchPromptTemplateTitle`、底栏 30px 对齐。
7. 跑外部模拟测试（`usercard-harness` 15 项 + `ai-bg-harness` 43 项），并尽量在真实 Discourse 做端到端验证。
8. 在真实 LinuxDo 登录态手动验收关键交互（名片、Esc 层级、Boost Enter、AI 后台生成与模板回显）。
9. 更新 `@version`。
10. 按 `AGENTS.md` 提交并推送，如实报告结果。
11. 回复用户时附上本次改完文件的绝对路径（用户偏好）。

---

## 15. 不要做

- 不要把 `view` 设为沙箱 `window`。
- 不要在代理点击前 `preventDefault()`。
- 不要给头像链接加会绕过 `bindActions` 的结构性改动。
- 不要改 `.ldp-author` / `.ldp-user` / `.ldp-post-head` 的类名或层级；回复框和 AI 作者提取依赖它们。
- 不要格式化 `AI_SP` 或让自动格式化工具重排长字符串。
- 不要用自动更新把 `.txt` 覆盖成主文件。
- 不要在 AI 底栏改动中删除 30px 高度 / `margin:0` / `box-sizing` 等显式重置，否则会被 Discourse 全局表单样式顶歪。
- 不要恢复「点击 AI 总结立即弹出全屏面板」或 `--当前提示词--` 静态占位。
- 不要在没有真实 LinuxDo 回归的情况下宣称「已完全修复」。
- 不要只改 README 版本号而不更新对应功能说明。
