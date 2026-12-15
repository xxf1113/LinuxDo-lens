# LinuxDo 增强阅读 + AI 总结 — Agent 交接文档

> 更新时间：2026-12-15  
> 交接版本：`v1.6.10`  
> 仓库：`D:\APP\LinuxDo增强阅读+AI总结`  
> 远程：`https://github.com/xxf1113/LinuxDo-lens.git`  
> 分支：`main`  
> 当前提交：`46b7734 修复: 移除油猴沙箱下 MouseEvent view:window 异常并完善原生名片唤起与层级`

---

## 1. 项目定位

这是一个面向 [LinuxDo](https://linux.do/) 的 Tampermonkey/Violentmonkey 用户脚本。

核心能力：

- 在 LinuxDo 列表页点击标题，直接在弹窗中阅读整帖，不离开列表页。
- 使用 Discourse 嵌套树 API 还原楼中楼层级。
- 支持点赞、回复、Boost、收藏、图片灯箱、视频占位播放、KaTeX 公式。
- 按真实停留时长上报已读进度。
- 右侧楼层导航、双向懒加载、通知链接直达楼层。
- 集成 AI 总结，支持内置 AI 与任意 OpenAI 兼容 API。
- 点击弹窗内用户头像，唤起 Discourse 原生 `#user-card` 用户名片。

主文件是单文件油猴脚本，没有构建系统，没有 npm 工程。

---

## 2. 文件职责

| 文件 | 作用 | 注意事项 |
|---|---|---|
| `LinuxDo 增强阅读集成AI.user.js` | 生产主文件，增强阅读 + AI 总结 | 当前唯一需要维护的功能文件 |
| `LinuxDo 增强阅读.txt` | 增强阅读独立版参考源码 | 不是构建产物，不会自动同步主文件 |
| `AI网页内容总结.txt` | AI 总结独立版参考源码 | 同上 |
| `README.md` | 用户说明、功能表、技术细节 | 当前内容停留在 `v1.6.6`，版本号和更新日志已过期 |
| `AGENTS.md` | Agent 工作规则 | 要求每次改文件后自动提交并推送 |
| `AGENT_HANDOFF.md` | 本文档 | 交接信息 |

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

- `BASE = location.origin`，脚本依赖当前站点 origin。
- 生产目标只有 `https://linux.do/*`。
- 通过 Tampermonkey/Violentmonkey 加载。
- 更新后必须刷新 LinuxDo 页面。

安装/更新地址：

```text
https://raw.githubusercontent.com/xxf1113/LinuxDo-lens/main/LinuxDo%20%E5%A2%9E%E5%BC%BA%E9%98%85%E8%AF%BB%E9%9B%86%E6%88%90AI.user.js
```

---

## 4. 代码结构

主文件约 3500 行，由两个大 IIFE 组成：

1. 增强阅读模块：弹窗 UI、数据加载、渲染、交互、已读追踪。
2. AI 总结模块：配置、内容提取、API 调用、Markdown 渲染、设置面板。

### 4.1 模块索引（v1.6.10 行号）

| 行号 | 模块 | 说明 |
|---|---|---|
| 36 | `1. 样式` | 全部弹窗、楼层、Boost、灯箱、AI 面板 CSS |
| 497 | `2. 工具函数` | `esc`、`escAttr`、头像渲染等 |
| 519 | `2.7 原生用户名片桥接` | 本轮重点，头像 → 原生名片 |
| 737 | `2.5 嵌套树 API 封装` | `fetchNestedTree`、`fetchAllTopicPosts` |
| 869 | `2.6 Boosts 气泡渲染辅助` | `renderBoosts` |
| 885 | `3. 单图灯箱` | `openLightbox` |
| 943 | `4. 已读追踪器` | `createReadTracker` |
| 1020 | `6. 树形递归渲染` | `renderNestedTree` |
| 1108 | `7. 渲染单条` | `renderPost`，主楼/评论/楼中楼共用 |
| 1290 | `8. 回复框` | 回复 UI |
| 1353 | `9. 加载剩余子回复` | 楼中楼“展示更多” |
| 1444 | `10. 事件委托` | `bindActions`，楼层内交互总入口 |
| 1648 | `12. 收藏` | 收藏绑定 |
| 1699 | `13. 定位` | 通知链接递归定位楼层 |
| 2074 | `14. 弹窗主体` | `openModal`，生命周期、加载、骨架屏、底部栏 |
| 2797 | 名片内交互 | 名片链接新标签页、私信/聊天关闭阅读弹窗 |
| 2860 | `15. 拦截标题/通知点击` | 列表页入口 |
| 2909 | AI 模块开始 | AI 默认配置、模板 |
| 3253 | `initAISummary` | AI 面板初始化 |

行号会随改动漂移，优先用函数名搜索。

### 4.2 关键函数

| 函数 | 行号 | 作用 |
|---|---:|---|
| `getUserProfileUrl` | 502 | 构造 `/u/<username>`，过滤空用户名和“未知” |
| `renderAvatarHtml` | 507 | 统一生成头像 `<a data-user-card>` + `<img>` |
| `getUserCardEl` | 527 | 探测当前可见的原生名片 |
| `closeUserCard` | 553 | 关闭原生名片并清理代理 |
| `tryTriggerUserCardOnHost` | 574 | 在指定容器派发代理点击 |
| `openNativeUserCard` | 630 | 多容器探测、兜底、定时清理 |
| `fetchNestedTree` | 744 | `/n/-/<topicId>.json` |
| `fetchAllTopicPosts` | 757 | AI 总结全量抓取 |
| `renderBoosts` | 870 | Boost 气泡头像与内容 |
| `createReadTracker` | 944 | IntersectionObserver + timings 上报 |
| `renderPost` | 1108 | 单楼层 HTML |
| `bindActions` | 1444 | 弹窗内点击事件委托 |
| `openModal` | 2074 | 阅读弹窗生命周期 |
| `initAISummary` | 3253 | AI 面板 |
| `window.__LDP_AI__` | 3536 | 阅读模块调用 AI 模块的桥 |

---

## 5. 阅读弹窗数据流

### 5.1 入口

`15. 拦截标题/通知点击` 在 `document` 捕获阶段监听：

- `a.title`
- `a.raw-topic-link`
- `a.search-link`
- `a.search-result-topic`
- 菜单/搜索区域内的 `a[href*="/t/"]`

流程：

1. `parseTopicHref()` 解析 topicId 和 targetPostNumber。
2. 普通标题点击调用 `openModal(topicId, 0)`。
3. 通知链接调用 `openModal(topicId, targetPostNumber)`。
4. `openModal` 创建 `.ldp-overlay`，挂到 `document.body`。

### 5.2 正常阅读

1. `fetchNestedTree(topicId, 0)` 获取：
   - `op_post`
   - `roots`
   - `topic`
   - `has_more_roots`
2. 建立 `idToPost` 和 `ctx.postMap` 混合索引。
3. `renderPost(opPost)` 渲染主楼。
4. `renderNestedTree(roots)` 递归渲染评论。
5. `bindActions(modal, ctx)` 绑定楼层交互。
6. `tracker.start()` 启动已读追踪。

### 5.3 通知定位

有目标楼层时走扁平流定位：

1. `/t/<id>.json` 或附近帖子 API。
2. 递归展开目标楼层祖先链。
3. 滚动到目标楼层并高亮。
4. 定位完成后才开放双向懒加载。

### 5.4 懒加载

- 底部 sentinel + `IntersectionObserver` 触发 `loadDown()`。
- 顶部 sentinel 触发 `loadUp()`。
- 同时保留 scroll 兜底监听。
- 加载期间通过 sentinel/滚动位置保持视觉稳定。

---

## 6. 原生用户名片桥接（本轮重点）

### 6.1 目标

弹窗内头像点击后，弹出与 LinuxDo 原生完全一致的用户名片，包含状态、徽章、点数、作品集、关注等插件内容；不手写卡片。

### 6.2 实现方式

1. `renderAvatarHtml()` 生成：

```html
<a class="ldp-avatar-link"
   href="https://linux.do/u/<username>"
   data-user-card="<username>">...</a>
```

2. `bindActions` 先匹配头像链接：

```js
const avatarLink = e.target.closest(
  'a.ldp-avatar-link[data-user-card], a.ldp-b-avatar-link[data-user-card]');
```

3. 普通左键：
   - `preventDefault()`
   - `stopPropagation()`
   - `openNativeUserCard(username, avatarLink)`

4. `Ctrl/Cmd/Shift/Alt` 或非左键直接返回，保留浏览器原生新标签页行为。

5. `openNativeUserCard` 顺序探测：
   - `#main-outlet`
   - `.modal-container`
   - `#d-menu-portals`

6. 每个容器内创建一个固定定位、透明、`pointer-events:none` 的代理 `<a data-user-card>`，位置与头像 rect 对齐。

7. 向代理派发合成 `click`，让 Discourse 原生名片处理器接管。

8. 原生名片打开后，通过 CSS 提升到阅读弹窗之上。

### 6.3 绝对不能破坏的约束

#### A. 不能传 `view: window`

油猴沙箱下 `window` 可能是 Proxy，以下代码会同步抛异常：

```js
new MouseEvent('click', { view: window })
```

错误：

```text
TypeError: Failed to construct 'MouseEvent':
Failed to read the 'view' property from 'UIEventInit':
Failed to convert value to 'Window'.
```

因为 `bindActions` 是 `async`，异常会变成未捕获的 Promise rejection，表现为“点击头像完全无反应”。

当前代码已经移除所有 `view: window`。新增事件时不要加回去。

#### B. 不能在原生处理器之前 `preventDefault()`

Discourse 原生名片处理器会检查 `event.defaultPrevented`。如果代理锚点自己先 `preventDefault()`，原生处理器会直接放弃打开名片。

当前策略：

- 不提前阻止。
- 在 `window` 冒泡末端兜底：
  - 事件到达 `window` 且未 `defaultPrevented`：说明原生未接管，阻止页面跳转。
  - 事件未到达 `window`：原生处理器已 `stopPropagation()`，视为接管。
  - 事件到达 `window` 但已 `defaultPrevented`：也视为接管。

#### C. 容器探测依赖事件传播

真实 Discourse 验证结果：

- `#main-outlet` / `#d-menu-portals` 内代理点击可唤起名片，事件不会冒泡到 `window`。
- `body` 内代理点击不会唤起名片，事件到达 `window`。
- 成功宿主会阻止冒泡，失败宿主会冒泡到底。

不要在代理锚点上加会提前阻止默认行为的 target 阶段监听器。

#### D. 切换头像

不需要先派发假 `Escape` 或 `pointerdown` 关闭旧名片。直接清理旧代理并向新头像代理派发点击，Discourse 原生逻辑会切换到新用户名。已在真实 Discourse 验证。

#### E. 代理清理竞态

`pointerdown` 的 450ms 清理定时器必须保存当时的代理引用：

```js
const anchorAtDown = ucProxyAnchor;
setTimeout(() => {
  if (ucProxyAnchor === anchorAtDown && !isUserCardOpen()) cleanupUserCardProxy();
}, 450);
```

否则切换头像时旧定时器可能误删刚创建的新代理。

### 6.4 未接管兜底

如果三个容器都没有接管：

```js
window.open(profileUrl, '_blank', 'noopener,noreferrer');
```

避免再次出现静默无反应。注意浏览器弹窗拦截器可能影响非用户手势场景，但当前调用发生在 click 流程内。

### 6.5 名片生命周期

- `body.ldp-open`：阅读弹窗打开时添加。
- `closeUserCard()`：点击 cloak 或派发 `keyup Escape` / `pointerdown`。
- 弹窗 `close()` 会先关闭名片。
- 点击遮罩层时：
  - `window` 捕获阶段记录 `ucCardOpenAtPointerDown`。
  - 如果当时名片开着，只关名片，不关阅读弹窗。
- `.ldp-body` 滚动时关闭名片，避免脱离头像位置。
- `Esc`：
  - 名片打开时只关名片。
  - 再按一次关闭阅读弹窗。

### 6.6 名片内链接

名片内部链接处理器在 `15. 拦截标题` 之前：

- 用户名、大头像、徽章、作品集等 `http/https` 链接：
  - 阻止 Ember SPA 跳转。
  - `window.open(url, '_blank', 'noopener,noreferrer')`。
  - 关闭名片，保留阅读弹窗。
- `.compose-pm` / `.chat-direct-message-btn`：
  - 下一 tick 关闭阅读弹窗，避免底部编辑器被遮罩挡住。

---

## 7. z-index 层级

阅读弹窗相关固定层级：

| 层级 | z-index |
|---|---:|
| AI 设置弹窗 `.ldp-ai-set-overlay` | `2147483500` |
| 阅读弹窗 `.ldp-overlay` | `2147483000` |
| 原生名片 cloak | `2147483510` |
| 原生名片 | `2147483520` |
| 图片灯箱 `.ldp-lightbox` | `2147483600` |

名片 CSS 同时覆盖：

- `#d-menu-portals:has([data-identifier="usercard"])`
- `.fk-d-menu[data-identifier="usercard"]`
- `.fk-d-menu-modal[data-identifier="usercard"]`
- `#user-card`
- `.user-card`

`#user-card` / `.user-card` 的宽泛规则只改 z-index。在 Discourse Meta 上，页面内确实存在一个隐藏的 `#user-card` 占位节点，但高度为 0，不会被误显示。

---

## 8. AI 总结模块

### 8.1 默认配置

```js
const AI_DEFAULT_CONFIG = {
  API_URL: 'https://api.deepseek.com',
  API_KEY: '',
  MAX_TOKENS: 5000,
  PROMPT: '请总结以下帖子内容...',
  MODEL: 'deepseek-v4-flash'
};
```

### 8.2 内置 AI

- `API_KEY` 为空时使用内置 AI。
- 内置 endpoint：`https://page-ag-testing-ohftxirgbn.cn-shanghai.fcapp.run`
- 请求：`/v1/chat/completions`
- `AI_SP` 是一段约 5380 字符的 deflate 压缩系统提示词。
- 历史事故：复制时丢失 2 个字符，导致内置 AI 全部报“请求超时”。

改动 AI 区域时：

- 不要格式化、换行、截断 `AI_SP`。
- 不要用会改写长字符串的自动格式化工具。

### 8.3 自定义 AI

- 任意 OpenAI 兼容 API。
- `GM.xmlHttpRequest` 发起跨域请求。
- `API_URL` 不需要 `/chat/completions` 后缀，脚本自动补全。
- 配置通过 `GM_getValue` / `GM_setValue` 持久化。

### 8.4 内容提取

- `ctx.fetchAllTopicPosts()` 全量抓取主楼 + 评论。
- 评论作为整体交给 AI，不逐条总结。
- 结果使用 markdown-it 渲染。

---

## 9. 测试与验证

### 9.1 最低要求

每次修改主文件后至少执行：

```powershell
node --check "LinuxDo 增强阅读集成AI.user.js"
```

### 9.2 外部模拟测试

测试文件不在仓库内，当前位于：

```text
D:\APP\Codex Desktop\TG帖子总结\ldp-preview\
```

核心文件：

| 文件 | 作用 |
|---|---|
| `usercard-harness.cjs` | 生成模拟 Discourse 页面 |
| `usercard-harness.html` | 注入真实用户脚本 + mock native card |
| `debug-full.cjs` | 真实 Discourse Meta 端到端打开阅读器并点头像 |
| `debug-interactions.cjs` | Esc / 外部点击 / 滚动 / 名片链接 |
| `debug-propagation.cjs` | 各宿主的事件冒泡行为 |
| `debug-switch.cjs` | 直接切换不同用户名片 |
| `debug-prevent.cjs` | 复现 defaultPrevented 导致名片不打开 |

模拟测试命令：

```powershell
node "ldp-preview\usercard-harness.cjs"
& "C:\Users\Administrator\AppData\Local\ms-playwright\chromium_headless_shell-1259\chrome-headless-shell-win64\chrome-headless-shell.exe" `
  --headless --disable-gpu --no-sandbox --virtual-time-budget=15000 `
  --dump-dom "file:///D:/APP/Codex%20Desktop/TG%E5%B8%96%E5%AD%90%E6%80%BB%E7%BB%93/ldp-preview/usercard-harness.html"
```

从 `<pre id="results">` 读取 `PASS` / `FAIL`。

当前模拟覆盖：

- 头像链接结构
- 原生名片打开
- `body.ldp-open`
- 名片 z-index
- Esc 只关名片
- 滚动只关名片
- 遮罩点击只关名片
- 名片链接新标签页
- 私信按钮关闭阅读器
- 代理清理
- Ctrl+点击不拦截
- 原生名片不可用时兜底打开主页

### 9.3 真实 Discourse 测试

LinuxDo 的 `/n/-/` 嵌套 API 不在 Discourse Meta 提供，测试时需要 Playwright `page.route()` 伪造：

```text
**/n/-/<topicId>.json*
```

返回结构：

```json
{
  "roots": [],
  "op_post": { ... },
  "topic": { "id": 1, "title": "...", "posts_count": 1 },
  "has_more_roots": false,
  "page": 0
}
```

Playwright 使用 Codex 运行时依赖：

```text
C:\Program Files\WindowsApps\OpenAI.CodexPrimaryRuntime.v26-1213-1200-0_26.1213.1200.0_x64__3k8sg7r9htsxt\dependencies\node\node_modules\playwright
```

本机代理：

```text
http://127.0.0.1:7890
```

### 9.4 LinuxDo 自动化限制

- `https://linux.do` 在 headless Chrome 下会触发 Cloudflare 真人验证。
- 带 Chrome 登录 profile 也可能仍被 challenge。
- 自动化失败不代表脚本失败。
- 最终发布前建议在真实登录态浏览器手动回归。

### 9.5 手动验收清单

1. 更新脚本后刷新 LinuxDo。
2. 点击主楼头像、评论头像、楼中楼头像、Boost 头像。
3. 名片应出现在头像附近，层级高于阅读弹窗。
4. 名片中的状态、徽章、作品集等 LinuxDo 插件内容应完整。
5. `Esc` 一次只关名片，再次才关阅读弹窗。
6. 点击遮罩、滚动阅读区应只关名片。
7. 点击名片内用户名/大头像/徽章，应新标签页打开。
8. 切换点击另一个头像，应直接切换到新用户名片。
9. 关闭阅读弹窗后：
   - 无 `.ldp-uc-proxy` 残留。
   - 无 `body.ldp-open` 残留。
10. 深浅主题下名片与阅读弹窗均正常。

---

## 10. Git 工作流

`AGENTS.md` 要求：

1. 每次修改文件后：

```powershell
git add <修改文件>
git commit -m "<简体中文描述>"
git push
```

2. 推送失败必须如实报告，不得假装成功。
3. 所有回复使用简体中文。

提交信息风格沿用仓库现有：

- `功能: ...`
- `修复: ...`
- `UI: ...`

---

## 11. 最近提交

| 提交 | 内容 |
|---|---|
| `46b7734` | 移除油猴沙箱 `view: window`；多容器探测；名片层级；代理竞态修复；`v1.6.10` |
| `3216e9e` | 移除代理锚点提前 `preventDefault()`；`v1.6.9` |
| `c7eb26d` | 首次接入原生名片代理桥接；`v1.6.8` |
| `55be49b` | 头像直接新标签页打开主页；`v1.6.7` |
| `8b0d02f` | UI：收窄楼层胶囊并右移 |
| `dc84289` | UI：楼层胶囊改为竖向长条 |

---

## 12. 已知风险与待办

### 12.1 README 过期

`README.md` 仍写 `v1.6.6`，文件说明和更新日志没有包含：

- 头像主页链接
- 原生用户名片
- `v1.6.7` ~ `v1.6.10`

如果用户要求文档同步，优先更新 README 的文件说明、技术细节和更新日志。

### 12.2 LinuxDo 原生名片 DOM 可能随插件变化

当前 `getUserCardEl()` 匹配：

```js
'.fk-d-menu[data-identifier="usercard"], ' +
'.fk-d-menu-modal[data-identifier="usercard"], ' +
'#user-card.show'
```

如果 LinuxDo 升级 Discourse 或换用新 float-kit 结构：

- 先检查真实 DOM。
- 优先新增 selector，不要删旧 selector。
- 保持 `rect.width > 0 && rect.height > 0` 的可见性判断。

### 12.3 兜底新标签页可能被浏览器拦截

三个容器都失败时使用 `window.open`。若浏览器把该调用视为非用户手势，可能被弹窗拦截。当前调用在 click 事件内，通常允许。

### 12.4 模拟测试无法完全模拟 Tampermonkey

模拟测试运行在页面主世界，不是 TM 沙箱。`view: window` 异常通过 `new Proxy(window)` 复现，但其他沙箱差异仍需真实油猴验证。

### 12.5 AI_SP 长字符串脆弱

任何自动格式化、复制、IDE 换行都可能破坏。改动前后用长度校验：

```powershell
node -e "const s=require('fs').readFileSync('LinuxDo 增强阅读集成AI.user.js','utf8'); const m=s.match(/const AI_SP = '([^']+)'/); console.log(m[1].length)"
```

当前长度约 `5380`，不要接受明显变化。

### 12.6 两个 `.txt` 不是构建产物

主文件更新不会同步 `.txt`。不要在未确认时批量替换 `.txt`。

### 12.7 没有仓库内测试

当前测试脚本在外部工作区，未提交到仓库。若长期维护，建议后续把稳定的名片测试搬进仓库 `tests/`，但要先和用户确认。

---

## 13. 下一位 Agent 快速开始

建议顺序：

1. 阅读 `AGENTS.md`、本文件、主文件头部。
2. 确认 `git status -sb` 和最新提交。
3. 搜索关键函数，不要依赖固定行号。
4. 修改前先跑 `node --check`。
5. 涉及头像/名片时，先读第 6 节，确认：
   - 无 `view: window`
   - 无提前 `preventDefault`
   - 代理引用比对仍存在
   - z-index 层级未破坏
6. 跑外部模拟测试。
7. 尽量在真实 Discourse 做端到端验证。
8. 在真实 LinuxDo 登录态手动验收。
9. 更新版本号。
10. 按 `AGENTS.md` 提交并推送，如实报告结果。

---

## 14. 不要做

- 不要把 `view` 设为沙箱 `window`。
- 不要在代理点击前 `preventDefault()`。
- 不要给头像链接加会绕过 `bindActions` 的结构性改动。
- 不要改 `.ldp-author` / `.ldp-user` / `.ldp-post-head` 的类名或层级；回复框和 AI 作者提取依赖它们。
- 不要格式化 `AI_SP`。
- 不要用自动更新把 `.txt` 覆盖成主文件。
- 不要在没有真实 LinuxDo 回归的情况下宣称“已完全修复”。
- 不要只改 README 版本号而不更新对应功能说明。

