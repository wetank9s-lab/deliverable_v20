# V20 最终工程优化与独立交付版本 · 交付说明

- 日期：2026-12-18
- 开发工作区：`D:/MiniAppAnalysis/projects/wxeaf08774d5cc2d58/rebuild/current_live/`
- 独立交付目录：`D:/MiniAppAnalysis/projects/wxeaf08774d5cc2d58/deliverable_v20/`（275 MiB；不含 node_modules、dist、历史截图与调试脚本）
- 功能基线：接受 V19 全部成果并冻结；本轮不改业务 UI 与模块，仅做主包体积治理、双环境配置、高阶版真实交互、可移植交付与全量回归。
- 未执行：正式上传、提审、上线。

## 一、P0-1 主包体积治理

### 1. 微信开发者工具真实包体积（`cli.bat preview`，编译 + 上传前校验，不发布）

结果文件：`mp_evidence/V20_preview_info.json`（`size.total`、`size.packages[]`）。

| 包 | 字节 | 大小 |
|---|---:|---:|
| **合计 TOTAL** | 4,326,536 | 4.13 MiB |
| **main（主包）** | **826,242** | **806.9 KB**（平台上限 4096 KB，通过） |
| /pkg-shop-store/ | 731,965 | 714.8 KB |
| /pkg-shop/ | 671,210 | 655.5 KB |
| /pkg-mine/ | 499,916 | 488.2 KB |
| /pkg-works/ | 445,072 | 434.6 KB |
| /pkg-tool/ | 442,327 | 432.0 KB |
| /pkg-account/ | 356,200 | 347.9 KB |
| /pkg-audition/ | 353,604 | 345.3 KB |

对照：V19 磁盘统计 总 17.97 MiB / 主包 14.71 MiB / assets 13.12 MiB，开发者工具报 `main package source size … exceed max limit 4096KB`；V20 磁盘统计 175 文件 4.35 MiB、主包 0.96 MiB（1,010,175 B），开发者工具实测主包 806.9 KB，通过校验。

### 2. 资源引用图谱

工具：`tools/resource_graph.py` → `mp_evidence/resource_graph_v20.json`、`reports/resource_graph_v20.md`。
逐资源记录：大小、内容 SHA-256 哈希、引用页面（含状态）、所属分包/归属、实际显示尺寸（414 基准 CSS px × DPR3）、首屏必需、可独立加载、授权状态（用户授权采集）。

- 资源文件 103 个 / 0.40 MiB；首屏必需 68；跨分包共享 37；
- WXSS 内联 base64 14 处 / 原始 0.21 MiB / base64 0.28 MiB；
- 包内测试产物（build_meta.json / rects.json）0 个（已迁出至 `mp_evidence/`）。

### 3. 治理措施（生成器内自动执行）

- **缩略图与压缩**（`tools/optimize_assets.py`）：按采集几何显示尺寸 × DPR=3 等比缩放、不放大；JPEG/WebP 有损重编码（不透明 q84 / 透明 q86）；小图无收益时保留原图；保留被引用资源、不用透明占位图或缺失图；隐藏态资源保持原像素尺寸。原始 103 文件 14.95 MiB → 包内 4.35 MiB。
- **内联栅格重编码**：WXSS/WXML/data.js 内联 base64 栅格 236 处 → 183 处改写，base64 2,885,364 → 527,172 字符。
- **共享样式抽离**：跨页重复 WXSS 规则 59 条抽到 `miniprogram/common/wxss-inline-shared.wxss`，删除重复 382 处 / 2,170,856 字节。
- **归属优化（两个声音页面）**：`voice-shop` 与 `voice-shop-store` 共享资源按引用图谱归并：两页都首屏使用的资源归 main 单份存在、被两包引用（不盲目复制到两个分包）；仅单页使用或非首屏的资源归所在分包 `pkg-shop` / `pkg-shop-store`；可独立加载资源保持分包内自足。
- **遗留内联资源**：3 个 CSS 内联遗留资源（vip-pop / qr-popup / audio.ing 动画）由 `_inline_legacy_wxss` 按显示尺寸重编码为内联 data URI（动画 WebP）。
- **测试产物与可部署代码分离**：`rects.json`、`build_meta.json`、`*.full.css` 迁出小程序包体至 `mp_evidence/`；构建末尾清理包内验收残留与备份。
- **可移植修复**：干净目录复测时发现 `optimize_assets._find_capture()` 缺少 `<工程>/evidence/live_capture` 候选，会使遗留内联资源被删而 WXSS 仍引用（缺失图片）；已补齐候选并统一各工具的证据定位（`tools/evidence/capture_path.py`），修复后干净目录重建与开发工作区 175 个文件 SHA-256 完全一致。

### 4. 同口径视觉回归（`verification/visual_regression.py`）

- 基线 `verification/report/baseline_v19/shots` vs 当前 `verification/shots`，34 张原生截图，同设备/视口/DPR/尺寸（289×625，iPhone 12/13 Pro 390×844 DPR3）；尺寸不一致直接判失败、不缩放。
- 结果：34/34 尺寸一致；强差异（单通道差 > 24 且占比 > 0.5%）仅 1 张 `native_tool__default.png`（0.611%，工具页顶部 banner 二次压缩块效应，平均绝对差 0.552/255）；`native_tool__scrolled.png` 0.395%；其余 0.003%–0.053%。逐张目视对照（`verification/report/visual_diff/native_*_cmp.png`：基线 | 当前 | ×12 差异）确认无可见布局/功能差异；WebP / 动画 WebP / data URI 在模拟器渲染正常，无 404。

## 二、P0-2 两种独立运行配置

- 新增 `env/offline.json`（A 离线版）、`env/device-test.json`（B 真机测试版）与 `tools/build_env.py`；构建时注入 `miniprogram/env.js`、`miniprogram/env.json`、`h5/src/modules/env.generated.js`；`project.config.json` 的 `setting.urlCheck` 随环境自动为 false/true。
- 源码中分散的 7 处环回地址（extract / order / recharge-vip / wallet / watermark / integrated / mine / shopstore / h5 api.js，共 9 个源位置）全部改为读取集中配置；页面在受阻时设置 `blocked/blockedReason`、`h5Url=''` 并渲染受阻提示，不发起 `wx.request`。
- B 版校验规则：`https://host[:port]`（无路径）、主机 ∈ `allowedHosts`、非环回 IP、禁止生产域名后缀（moyin.com / moyin.cn / mobvoi.com）、`production=false`、`urlCheck=true`；三地址与白名单均空 = 合法受阻（exit 3）；有地址但配置不全/非法 = 拒绝（exit 1）。
- H5：`api.js` 三环境行为（offline 仅环回；device-test 忽略 `?api=`、仅白名单 https；受阻抛 `ENV_BLOCKED` 且不发 fetch）；`vite.config.js` 按 `env/<APP_ENV>.json` 的 `assetBase` 设置 base。
- 验证：`verification/env_runtime_test.mjs` **65/65 PASS**（真实生成器构建受阻/已配置变体 + Node 桩实例化页面 + 13 例拒绝规则 + H5 单元断言 + 包内零环回硬编码检查）。

## 三、P0-3 高阶版真实交互

- 重写 `h5/src/interactions.js` 与 `h5/src/App.vue`：真实控件事件驱动（键盘输入、点击、滚轮、滑动、搜索输入、确认/取消/遮罩、浏览器前进后退），新增 viewState/pending 机制、字数统计（千分位）、情绪/语速/语调/发音人选择与写回、参数保留、状态保持、模拟操作标记与提示。
- `verification/h5_editor_interactions.mjs` **49/49 PASS**（固定 414×653 DPR2，禁用 applyState 代替交互）：输入/清空/千分位/上限、17 项情绪、语速 4 档滚轮与滑动、语调两档、54 项发音人本地搜索过滤（「魔云」→3 项）与空态、确认/取消/遮罩、后退前进状态保持、采集 7 状态快照、试听/配音/下载模拟 toast 与 `data-simulated`、零外发请求。
- 生产构建冒烟 `h5_dist_smoke.mjs` **23/23 PASS**（`h5/dist` 121 文件 39.34 MiB，7 状态与 dev 渲染像素对照通过，extract/order 无 404）。

## 四、P1 可移植工程交付与干净目录验证

- 交付目录 `deliverable_v20/`：见其 `README.md`。所有脚本去除 D 盘固定路径依赖：`verification/_portable.mjs`（ROOT/Chrome/live_capture）、`verification/native/_env.cjs`（devtools CLI/automator/ROOT）、`tools/evidence/capture_path.py`（各 Python 工具统一证据定位）、`tools/requirements.txt`（Pillow）、`verification/package.json` 加入 `miniprogram-automator ^0.12.1` 并生成 `package-lock.json`。
- 调试脚本、探针、`.bak` 备份、历史报告/截图不进入交付目录；`evidence/live_capture`（208 MiB）与代码分开存放；Mock 运行日志不交付。
- **干净目录验证**（`%TEMP%\v20_clean_test` 全新复制）：`npm ci`（h5 31 包 / verification 80 包）→ `build_h5`、`build_mp`、`mp_harness`、`build_mock`、`npm run build`（裁剪至 121 文件 39.34 MiB）→ 全量验收：
  - 生成的小程序 175 文件与开发工作区逐文件 SHA-256 一致；
  - `env_runtime_test` 65/65、`webview_v18_test` 99/99、`webview_v19_test` 44/44、`h5_editor_interactions` 49/49、`h5_dist_smoke` 23/23；
  - 微信开发者工具原生：27 状态 + 11 交互 PASS（`verdict PASS`，0 外部 URL、0 报错、Mock 20 次命中 0 未命中）、集成 PASS、容器 V18 14/14、容器 V19 22/22；
  - `scan_secrets` 0 命中、`release_preflight` `PREFLIGHT_OK_LOCAL_OFFLINE`。
  - 期间发现并修复 1 个真实移植缺陷（见 P0-1 §3 可移植修复）与 2 处交付缺件（垫片静态文件、依赖锁）；修复后复测全部通过。

## 五、P1 保持 V19 全部功能回归

| 项目 | 数量 | 结果 |
|---|---:|---|
| 小程序原生状态 | 27 状态 / 13 页 / 8 包 | PASS（0 hardFail、0 needsReview、27 互异像素哈希） |
| 原生本地交互 | 11 项（`run_interactions` 16 检查） | PASS |
| 容器集成 | base↔高阶↔extract/order | PASS（local-dev conditions） |
| H5 WebView | 179 = 99 + 44 + 14 + 22 | 0 失败 |
| 高阶版 | 7 状态 + 49 交互 | PASS |
| 生产产物冒烟 | 23 | PASS |
| 环境运行时 | 65 | PASS |
| 媒体审计 | 148 PNG（本次运行） | 0 文本块 / 0 嫌疑 |
| 密钥门禁 | 开发区 1162 / 交付 1546 文件 | 0 命中 |
| 视觉回归 | 34 | 34 尺寸一致；1 张超阈值（已目视确认无可见影响） |

## 六、P2 发布准备与剩余条件

### 两种版本实际运行方式

- **A 本地离线完整版**：`pip install -r tools\requirements.txt` → `cd h5 && npm ci`、`cd verification && npm ci` → `run.cmd regen` → `run.cmd dev`（5180/5192/5195）→ 浏览器打开 `http://127.0.0.1:5180/`；开发者工具导入 `miniprogram/`（测试 AppID，urlCheck=false）。验收：`run.cmd verify`；原生：`run.cmd native`；视觉回归：`run.cmd visreg`。
- **B 合法真机测试版**：填写 `env/device-test.json`（授权 HTTPS 测试域名 + allowedHosts）→ `set APP_ENV=device-test` → `run.cmd regen`（或 `run.cmd regenb`）→ 部署 `h5/dist` 与 HTTPS 测试 API → 开发者工具「预览」扫码（urlCheck=true）。未配置时为受阻模式（明确提示、无网络请求）。
- 工程位置：开发工作区 `rebuild/current_live/`；交付目录 `deliverable_v20/`。

### 剩余发布条件（需用户本人完成）

1. 测试 AppID `wx6b79d2581cd08d33` 归属确认；开发者工具用本人微信扫码登录（原生验收 / 真机预览）。
2. 微信公众平台配置已 ICP 备案的 HTTPS 业务域名并放置校验文件；部署 HTTPS 测试 API 与 `h5/dist`（独立测试域名，禁止生产域名与真实生产服务）。
3. 填写 `env/device-test.json` 并重建 B 版；真机验证 WebView、安全区与软键盘。
4. 如需撤销历史采集会话泄露风险：由账号本人在微信/目标账号安全设置中撤销历史登录凭据（本工程未保存真实凭据）。
5. 正式上传/提审/上线前：确认正式 AppID 包体规则、版本说明与隐私合规材料，由账号管理员本人在开发者工具上传并提审。
