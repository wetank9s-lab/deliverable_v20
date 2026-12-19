# 魔音工坊配音助手 · 离线重建工程（V20 独立交付版）

本目录是可复制到其他 Windows 电脑独立运行、独立重建、独立验收的完整工程交付，包含：

- 微信小程序完整可编辑源码（生成器 + 页面源 + 已生成的离线可运行产物）
- 高阶版编辑器 H5 完整可编辑源码（Vue 3 + Vite）
- 文案提取 / 消费记录 WebView 模块 H5 源码（Vue 3 + Vite）
- 本地离线 Mock（fixtures + 本地服务，无任何生产请求）
- 原创重绘/采集资源与授权说明
- 两种独立运行配置：A 本地离线完整版（默认）/ B 合法真机测试版（HTTPS 白名单）
- 生成器、依赖锁定文件、一键脚本、自动化验收脚本
- 功能覆盖矩阵与未决事项说明

> 本工程仅用于**离线重建与测试**：不连接任何真实生产服务、不包含真实身份凭据与私人用户数据，不代为上传 / 提审 / 上线。

---

## 1. 目录结构

```
deliverable_v20/
├─ run.cmd                     一键脚本（Windows；命令见 §4）
├─ env/                        集中环境配置（唯一地址来源）
│  ├─ offline.json             A 本地离线完整版（127.0.0.1:5195 / 5180，urlCheck=false）
│  └─ device-test.json         B 合法真机测试版（留空 = 受阻模式；填授权 HTTPS 域名后启用）
├─ tools/                      生成器与检查工具（Python）
│  ├─ build_env.py             环境校验 + 注入（env.js / env.json / env.generated.js）
│  ├─ build_mp.py              小程序生成器（证据 → 13 页 / 27 状态 → miniprogram/）
│  ├─ build_h5.py              H5 生成器（证据 → h5/src 的编辑器视图与样式）
│  ├─ build_mock.py            从脱敏 HAR 生成离线 Mock fixtures 与 manifest
│  ├─ mp_harness.py            浏览器渲染垫片生成（verification/mp_harness 页面）
│  ├─ optimize_assets.py       资源治理（缩略图/WebP 重编码/内联栅格重编码/归属）
│  ├─ prune_h5_dist.py         H5 生产产物裁剪（h5 postbuild）
│  ├─ resource_graph.py        资源引用图谱（mp_evidence/resource_graph_v20.json）
│  ├─ scan_secrets.py          凭据扫描门禁（命中即失败）
│  ├─ release_preflight.py     发布前置检查（只读）
│  ├─ make_v17/v18/v19_matrix.py  汇总验收矩阵
│  ├─ requirements.txt         Python 依赖（Pillow）
│  └─ evidence/                采集文档解析（DOM/CSSOM 模型 + capture_path 定位）
├─ custom/ custom_pages/ integration/
│                              小程序页面源码（手写编辑区；build_mp 会合并生成）
├─ miniprogram/                已生成的离线小程序产物（开发者工具可直接导入）
├─ h5/                         高阶版 H5 源码（package.json / package-lock.json / public / src）
├─ mock/                       离线 Mock（mock_server.mjs / services.json / fixtures）
├─ evidence/live_capture/      采集证据（生成器输入；脱敏，与代码分离存放）
├─ verification/               验收脚本与依赖锁（见 §5）
│  ├─ package.json / package-lock.json
│  ├─ _portable.mjs            路径/浏览器可移植解析
│  ├─ env_runtime_test.mjs     两种环境运行时自动化（65 项）
│  ├─ webview_v18_test.mjs     V18 WebView 浏览器验收（99 项）
│  ├─ webview_v19_test.mjs     V19 回归（44 项）
│  ├─ h5_editor_interactions.mjs  高阶版真实交互（49 项）
│  ├─ h5_dist_smoke.mjs        H5 生产产物冒烟（23 项）
│  ├─ media_audit.mjs          PNG 文本块/敏感信息扫描
│  ├─ visual_regression.py     同口径视觉回归（Pillow）
│  ├─ native/                  微信开发者工具官方自动化原生验收
│  ├─ fixtures/                ffmpeg 生成的 3s / 21min 测试 MP4
│  ├─ mp_harness/              渲染垫片静态文件（runtime.js / runtime.css / default.html）
│  └─ report/baseline_v19/     同口径视觉回归基线（V19 原生截图 34 张）
└─ docs/
   ├─ COVERAGE_MATRIX.md       功能覆盖矩阵
   ├─ KNOWN_ISSUES.md          未决事项与限制
   └─ V20_DELIVERY.md          V20 版本交付说明（含验证记录）
```

**证据 / 产物 / 可部署代码分离**：`evidence/live_capture/` 是只读采集证据；`miniprogram/`、`h5/`、`mock/` 可用于运行与部署；运行验收后产生的 `verification/report/*.json`、`verification/shots/`、`verification/mp_harness/` 生成页、`mp_evidence/`、`h5/dist/`、`node_modules/` 都是可再生的测试/构建产物，随时可删除后重跑。

---

## 2. 环境要求

| 组件 | 版本 / 说明 |
|---|---|
| Windows 10/11 | `run.cmd` 为 cmd 批处理；脚本本身跨平台，macOS/Linux 可逐条执行等价命令 |
| Python | 3.10+（开发验证 3.13）；`pip install -r tools/requirements.txt`（Pillow） |
| Node.js / npm | Node 18+（验证 22.23.4），npm 10+；H5 与 verification 各有 `package-lock.json`，用 `npm ci` 安装 |
| Chromium / Chrome | 浏览器验收需要；优先 `CHROME_PATH` 环境变量，其次自动探测系统 Chrome/Edge 与 Playwright 缓存；缺失可执行 `npx playwright install chromium` |
| 微信开发者工具 | 仅原生验收（`run.cmd native`）与真机测试版需要；须用本人微信登录测试 AppID `wx6b79d2581cd08d33`；`cli.bat` 不在默认位置时设置 `WX_DEVTOOLS_CLI` |
| ffmpeg | 仅重新生成 `verification/fixtures/*.mp4` 时需要；交付已自带夹具 |
| 微信小程序基础库 | `project.config.json` 中 libVersion `3.18.2`（离线版 `urlCheck=false`；真机测试版自动切换为 `urlCheck=true`） |

---

## 3. 快速开始（A 本地离线完整版，默认）

```bat
pip install -r tools\requirements.txt
cd h5 && npm ci && cd ..\verification && npm ci && cd ..
run.cmd regen        :: 密钥扫描 → 环境校验 → 生成 H5 → 生成小程序 → 生成垫片 → 生成 Mock → 构建并裁剪 H5 dist
run.cmd dev          :: 启动 H5 开发服务 127.0.0.1:5180、渲染垫片 127.0.0.1:5192、离线 Mock 127.0.0.1:5195
```

- 高阶版 H5 编辑器：`http://127.0.0.1:5180/`（`?state=default|text|header-expanded|emotion-picker|pitch-picker|speed-picker|voice-picker`）
- 文案提取 / 消费记录 H5：`http://127.0.0.1:5180/extract.html`、`http://127.0.0.1:5180/order.html`
- 小程序浏览器垫片：`http://127.0.0.1:5192/default.html`（仅渲染对比用，不等同真机）
- 微信开发者工具：导入 `miniprogram/` 目录（AppID `wx6b79d2581cd08d33`，测试号；离线版已关闭域名校验，仅访问 127.0.0.1）
- 验收：`run.cmd verify`（需 `dev` 运行中）；原生验收另需开发者工具已登录：`run.cmd native`
- 同口径视觉回归（需先跑过 `run.cmd native` 生成当前截图）：`run.cmd visreg`

---

## 4. run.cmd 命令

| 命令 | 作用 |
|---|---|
| `run.cmd regen` | 完整离线重建（A 版），含 H5 dist 构建与裁剪 |
| `run.cmd regen-b` | 以 `APP_ENV=device-test` 重建（B 版；未填 `env\device-test.json` 时为受阻模式） |
| `run.cmd dev` | 启动 5180 / 5192 / 5195 三个本地服务 |
| `run.cmd verify` | 环境运行时 + V18/V19 + 高阶版交互 + 媒体审计 + 产物冒烟 + 矩阵 |
| `run.cmd native` | 开发者工具原生验收：11 项交互 → 容器集成 → V18/V19 容器 → 27 状态回归 |
| `run.cmd envcheck` | 校验当前 `APP_ENV` 配置文件（0 可用 / 3 合法受阻 / 1 非法） |
| `run.cmd envtest` | 环境运行时自动化验证（65 项，不需要任何服务） |
| `run.cmd h5mod` / `run.cmd h5ed` | 单独运行 V18 WebView（99 项）/ 高阶版交互（49 项） |
| `run.cmd visreg` | 同口径视觉回归（基线 vs 当前，34 张） |
| `run.cmd secrets` | 凭据扫描门禁（只读） |
| `run.cmd audit` | 截图 PNG 文本块/敏感信息扫描 |
| `run.cmd release` | 发布前置检查（只读，输出 `verification/report/release_preflight.json`） |
| `run.cmd matrix` | 汇总 V18/V19 WebView 矩阵 |
| `run.cmd all` | regen → dev → verify |

---

## 5. 验收脚本与预期结果

在 `run.cmd dev` 已启动的前提下：

| 脚本 | 检查数 | 预期 | 说明 |
|---|---:|---|---|
| `node verification/env_runtime_test.mjs` | 65 | 65/65 PASS | 离线 / 受阻 / 已配置三态页面运行时、非法配置拒绝、H5 `api.js` 三环境；不依赖服务 |
| `node verification/webview_v18_test.mjs` | 99 | 99/99 PASS | 文案提取（链接/文件/历史）+ 消费记录（开票历史）真实输入、状态、返回、网络隔离、参考比对 |
| `node verification/webview_v19_test.mjs` | 44 | 44/44 PASS | FAB 安全区、Toast 生命周期、时长口径分层、多视口、容器外壳 |
| `node verification/h5_editor_interactions.mjs` | 49 | 49/49 PASS | 高阶版真实控件：输入/清空/字数/情绪/语速/语调/发音人搜索/取消确认/返回保持/模拟标记 |
| `node verification/h5_dist_smoke.mjs` | 23 | 23/23 PASS | 直接托管 `h5/dist`，7 状态对照 dev 渲染 + extract/order 无 404 |
| `node verification/media_audit.mjs` | — | 0 嫌疑 | PNG 文本块扫描 + 人工联络表 |
| `node verification/native/run_native.cjs` | 27 状态 + 11 交互 | PASS | 需微信开发者工具已登录测试 AppID；模拟器 iPhone 12/13 Pro 390×844 DPR3 |
| `node verification/native/run_interactions.cjs` | 16 | 16/16 PASS | 本地数据层真实交互（输入/清空/状态/搜索/底部导航/自建页/水印/CDK/滚动等） |
| `node verification/native/run_integration.cjs` | 容器集成 | PASS | 基础版↔高阶版 H5↔extract/order 容器与返回栈 |
| `node verification/native/run_webview_v18.cjs` | 14 | 14/14 PASS | 容器内 extract×3 + order 显示与整屏截图 |
| `node verification/native/run_webview_v19.cjs` | 22 | 22/22 PASS | 历史详情、开票历史、逐级返回栈、单层导航结构 |
| `python verification/visual_regression.py ...` | 34 张 | 见报告 | 同设备/视口/DPR/尺寸，尺寸不一致直接失败不缩放 |
| `python tools/scan_secrets.py` | 全目录 | 0 命中 | 真实凭据门禁（JWT / token / 手机号 / openid 等） |
| `python tools/release_preflight.py` | — | 只读报告 | AppID、开发者工具真实包体积、环境配置、环回字面量、产物完整性 |

V20 交付前在**全新临时目录**（复制本交付包 → `npm ci`×2 → 全量重建 → 上述脚本）复测：65/65、99/99、44/44、49/49、23/23、27 状态 + 11 交互、14/14、22/22、集成 PASS、密钥 0 命中，且生成的小程序 175 个文件与开发工作区逐文件 SHA-256 完全一致。详见 `docs/V20_DELIVERY.md`。

---

## 6. 两种独立运行配置

所有业务地址集中在 `env/*.json`，由 `tools/build_env.py` 在构建时注入 `miniprogram/env.js`、`miniprogram/env.json`、`h5/src/modules/env.generated.js`；页面/模块代码不再写死地址。

### A. 本地离线完整版（`env/offline.json`，默认）

`apiBase=http://127.0.0.1:5195`、`webviewBase=http://127.0.0.1:5180`、`allowedHosts=[127.0.0.1, localhost]`、`urlCheck=false`、`production=false`。
H5 中 `?api=` 参数仅允许环回地址，其余回退到默认本地 Mock；不发起任何外部请求。

### B. 合法真机测试版（`env/device-test.json`）

```json
{
  "mode": "device-test",
  "apiBase": "https://api-test.example.com",
  "webviewBase": "https://h5-test.example.com",
  "assetBase": "",
  "allowedHosts": ["api-test.example.com", "h5-test.example.com"],
  "urlCheck": true,
  "production": false
}
```

- `apiBase` / `webviewBase` 必须为 `https://host[:port]`（不带路径），主机必须在 `allowedHosts` 内，且不得是生产域名（`forbiddenHostSuffixes`: `moyin.com` / `moyin.cn` / `mobvoi.com`）；`production` 必须为 `false`；`urlCheck` 恒为 `true`（真机走平台域名校验）。
- 三项地址与 `allowedHosts` 全空 = **合法但受阻**：构建成功，但所有网络页面显示明确受阻提示、不渲染 `web-view`、不发起任何 `wx.request`，**不会回落到本地 Mock 或其他环境**。
- 有地址但缺 `allowedHosts` / 非 https / 命中生产域名 / 缺字段 = 校验失败（`exit 1`）。
- 构建：`set APP_ENV=device-test` 后 `run.cmd regen`；产出的小程序与 `h5/dist` 部署到授权 HTTPS 域名后，用开发者工具「预览」由本人手机扫码。H5 生产构建（`h5/npm run build`）同样读取 `APP_ENV` 决定 `assetBase`。

`python tools/build_env.py --env device-test --check`：0=可用 / 3=合法受阻 / 1=非法。

---

## 7. 环境变量

| 变量 | 作用 |
|---|---|
| `APP_ENV` | `offline`（默认）或 `device-test`；`build_mp.py` / `build_h5.py` / `build_env.py` / `vite.config.js` / `run.cmd` 共用 |
| `APP_ENV_FILE` | 指定自定义环境 JSON（验证脚本用它生成临时配置变体） |
| `LIVE_CAPTURE` | 采集证据目录（默认自动定位 `<工程>/evidence/live_capture` 或开发布局 `../live_capture`） |
| `WX_DEVTOOLS_CLI` | 微信开发者工具 `cli.bat` 路径 |
| `MINIPROGRAM_AUTOMATOR` | 指定 `miniprogram-automator` 安装目录（默认来自 `verification/node_modules`） |
| `CHROME_PATH` / `PLAYWRIGHT_CHROMIUM_EXECUTABLE` | 浏览器验收用的 Chromium/Chrome 可执行文件 |
| `H5_URL` / `MOCK_URL` | 浏览器验收访问的 H5（默认 `http://127.0.0.1:5180`）与 Mock（默认 `http://127.0.0.1:5195`） |
| `H5_PORT` | `vite dev` 端口（默认 5180） |
| `MP_OUT` / `H5_OUT` | 生成器输出目录（默认 `miniprogram/`、`h5/`；验证脚本用于生成临时变体） |
| `MP_DIR` / `NATIVE_PORT` | 原生验收使用的小程序目录（默认 `miniprogram`）/ 自动化端口 |

---

## 8. 安全与数据

- 仅使用本地环回 Mock（`mock_server.mjs`，`production=false`，未知请求直接失败）；离线构建产物内无外部 URL。
- 测试 AppID `wx6b79d2581cd08d33` 为个人测试号，非生产账号；凭据、Cookie、真实手机号等已在采集阶段脱敏，`scan_secrets.py` 0 命中；必要时由账号本人在微信公众平台/开发者工具撤销历史会话。
- 采集资源仅用于本项目离线重建与验收（见资源图谱 `authorization` 字段与 `docs/KNOWN_ISSUES.md`）；不随包分发任何真实用户数据。
- 本工程不执行上传、提审、上线。
