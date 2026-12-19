# 未决事项与已知限制（V20）

## 1. 功能边界（离线重建，非生产实现）

| 功能 | 现状 | 说明 |
|---|---|---|
| 语音合成 / 配音生成（高阶版 b45） | **模拟** | 点击显示「模拟：离线重建不调用语音合成服务（不扣费、不上传）」；不发请求、不产生音频 |
| 试听 / 下载（高阶版 b44 / b47 / b48） | **模拟** | 同上；带 `data-simulated` 与 toast 标记 |
| 文案提取「文件」解析 | **Mock 字段校验** | `/api/extract/file` 仅按请求字段校验时长（3s 通过 / 21min 返回 422 超长）；不解析真实媒体字节（`capabilities.mediaParsing=false`、`durationSource=request-field`），未实现真实转写 |
| 抖音/链接提取、消费记录、开票历史、钱包、会员、CDK、支付 | **离线 Mock** | fixtures 来自脱敏 HAR 与本地服务端逻辑；支付/开票/充值仅模拟状态，不接真实业务 |
| 水印解析 | **Mock** | 演示视频结果 3 种格式；受权限/付费内容返回明确「不尝试绕过」 |
| 高阶版原始内部业务 | 未重建 | `pkg-audition/audition-web` 仅外壳（H5 高阶版由本工程 `h5/` 重建 7 状态与编辑器交互） |

## 2. 真机 / 发布相关（需用户本人完成）

- **B 合法真机测试版尚未配置**：`env/device-test.json` 为空 → 构建为受阻模式（所有网络页面显示明确提示，不静默连本地或生产）。需本人：
  1. 在微信公众平台为测试 AppID 配置已 ICP 备案的 HTTPS 业务域名并放置校验文件；
  2. 部署 HTTPS 测试 API 与 `h5/dist`（建议用独立测试子域名 + 测试证书，禁止生产域名）；
  3. 填写 `env/device-test.json` 的 `apiBase / webviewBase / allowedHosts` 后 `set APP_ENV=device-test` 重建；
  4. 用本人微信登录开发者工具并「预览」扫码。
- 真机上的安全区、软键盘、字号缩放、WebView 与浏览器差异**未在真机验证**：键盘/安全区/多视口仅在桌面 Chromium 与开发者工具模拟器中做等价验证（`webview_v19_test.mjs` 15 项、`h5_editor_interactions.mjs`）。
- 平台包体规则随账号类型/时间可能变化：本工程实测测试 AppID 主包源码上限 **4096 KB**（开发者工具 `preview` 校验），当前主包 806.9 KB 通过；正式 AppID 的实际上限以公众平台为准。分包单包大小未触及上限。
- 未执行：正式上传、提审、上线、真实支付/开票/合成接口联调。

## 3. 已验证但有残留风险/需知悉的点

- **截图压缩微差**：同口径视觉回归 34 张中仅 `native_tool__default.png` 强差异 0.611%（超 0.5% 阈值），差异为工具页顶部 banner 在资源重编码后的轻微块效应（平均绝对差 0.552/255），目视对照无可见影响；`native_tool__scrolled.png` 0.395%。其余为状态栏时间等小区域微差。
- **Mock health 版本号**：`mock/services.json` 与 `/api/health` 仍返回 `version: "v19"`（V19 验收入口断言依赖），未升为 v20；仅版本标识，不影响功能。
- **H5 dist 体积**：`h5/dist` 121 文件 39.34 MiB（裁剪后仍含高阶版设计素材/字体等公共资源副本），部署时请注意静态资源 HTTPS 与缓存策略；不包含 `node_modules` 与测试产物。
- **原生验收依赖环境**：`run.cmd native` 需要本机微信开发者工具已登录测试 AppID、`cli.bat` 可执行、9430 等自动化端口可用；连续多次调用有时需等待 1–2 秒重连（脚本已内置重连重试）。
- **采集证据授权**：`evidence/live_capture` 为 V16 采集与用户授权复用的原始证据（已脱敏，0 凭据命中）；资源在资源图谱中标注「用户授权采集」。若对外分发交付包，请确认该授权范围；仅内部/测试使用无碍。
- **平台特定脚本**：`verification/native/gdi_shot.py`、`focus_window.py` 使用 Windows GDI/ctypes（仅辅助截图对照）；macOS/Linux 下浏览器验收与生成器可用，原生开发者工具自动化未验证。
- **测试产物**：`verification/report/*.json`、`verification/shots/*.png`、`verification/mp_harness/` 生成页、`mp_evidence/` 均为可再生产物；交付目录仅保留 `verification/report/baseline_v19/` 作为视觉回归基线，其余不随包附带。
- **未实现的旧版比对工具**：V14–V19 期间的一次性截图对比/探针脚本（`capture_h5.mjs`、`compare_*.mjs`、`probe*.mjs`、`*.bak.*` 等）属于调试历史，未纳入交付目录，保留在开发工作区。
- **字体与外部 CSS**：高阶版 H5 的字体/样式来自采集时的内联与本地资源，无外链；如平台升级导致 CSS 特性差异，需以 `h5_editor_interactions.mjs` 与视觉回归复测。
- **未决产品项**：日期筛选档位、订单详情/开票字段、高阶版原始内部页面文案仍为推断/Mock 占位，与线上 416 版本功能不等价；真实语音合成、真实媒体验证需接入合法生产/测试服务后另立需求。
