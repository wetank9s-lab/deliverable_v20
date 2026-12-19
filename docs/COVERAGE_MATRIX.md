# V20 功能覆盖矩阵

> 口径：以 V20 交付前最后一次完整回归结果为准（开发工作区与全新临时目录各执行一次，结论一致）。
> 机器可读报告位于 `verification/report/`（运行验收后生成）。

## 1. 微信小程序原生（13 页 / 27 状态，模拟器 iPhone 12/13 Pro 390×844 DPR3）

| 页面 | 分包 | 状态 | 验收 |
|---|---|---|---:|
| editor（基础版编辑器） | main | default, keyboard-collapsed, multi-pronunciation, pause-panel, text-input, voice-settings | 6 |
| tool（工具） | pkg-tool | default, scrolled | 2 |
| voice-shop（找好声音 A） | pkg-shop | default | 1 |
| voice-shop-store（声音商店 B） | pkg-shop-store | tab-sound, search-focus, search-empty, voice-detail | 4 |
| mine-new（我的） | pkg-mine | default, scrolled, cdk-exchange | 3 |
| works（我的作品） | pkg-works | default | 1 |
| account（账号管理） | pkg-account | default | 1 |
| audition-web（高阶版外壳） | pkg-audition | default | 1 |
| watermark（一键解析视频） | pkg-tool | onekey-parse | 1 |
| extract（文案提取容器） | pkg-tool | link-extract-panel, file-extract-panel, history-extract | 3 |
| wallet（我的钱包） | pkg-mine | wallet | 1 |
| recharge-vip（会员中心） | pkg-mine | vip-service, vip-center | 2 |
| order（消费记录容器） | pkg-mine | records | 1 |
| **合计** | 8 个代码包 | | **27** |

- `run_native.cjs`：27/27 状态编译通过、PNG SHA-256 + RGBA 像素哈希 27/27 互异、0 硬失败、0 待复核；`externalUrlHits=0`、`consoleErrorOrWarn=0`、`exceptions=0`、Mock 调用 +20 / 未命中 0。

### 原生 11 项交互（`run_native.cjs` + `run_interactions.cjs` 16 项）

| # | 交互 | 结果 |
|---|---|---:|
| 1 | 基础版文本输入（任意文本，含空/英文/中文/emoji/100 字）与清空、字数统计 | PASS |
| 2 | 基础版 6 状态切换且编辑内容保留 | PASS |
| 3 | 底部 Tab 导航（editor → tool 等） | PASS |
| 4 | 搜索过滤（魔云熙 / 空态 / 重置）与发音人详情 | PASS |
| 5 | 一键解析：链接输入、格式校验、解析结果（3 格式）、权限受限错误、帮助弹层 | PASS |
| 6 | 钱包：券/账单切换、充值入口 | PASS |
| 7 | 会员中心：福利弹层、放弃福利、套餐选择（wordpack/standard/premium）、购买点击（仅状态） | PASS |
| 8 | CDK 兑换：空码、无效码、有效测试码 `TEST-CDKO-0001`、关闭复位 | PASS |
| 9 | 声音商店搜索/空态/详情/关闭 | PASS |
| 10 | WebView 容器导航（extract 3 状态 + order，h5Url 来自 env 配置） | PASS |
| 11 | 滚动交互（tool / mine-new scroll-view 下滚与复位） | PASS |

## 2. H5 WebView 179 项检查

| 套件 | 检查数 | 结果 | 说明 |
|---|---:|---|---|
| `webview_v18_test.mjs`（H5 独立浏览器） | 99 | 99/99 PASS | 链接提取 14、文件提取 12、提取历史 16、路由/返回 11、消费记录 21、隔离 2、参考对比 14、结构 6、控制台 3 |
| `webview_v19_test.mjs`（H5 独立浏览器） | 44 | 44/44 PASS | FAB 7、Toast 8、时长口径 7、多视口 6、安全区 4、键盘 5、外壳 4、控制台 3 |
| `native/run_webview_v18.cjs`（容器内） | 14 | 14/14 PASS | extract×3 + order 容器状态、原生标题、整屏截图、逐级返回、返回基础版 |
| `native/run_webview_v19.cjs`（容器内） | 22 | 22/22 PASS | 历史详情、开票历史、两级返回、5→1 返回栈、单层导航结构 |
| **合计** | **179** | **0 失败** | 容器测试需开发者工具；H5 独立测试需 5180 + 5195 |

## 3. 高阶版 H5 编辑器（7 状态 + 49 项真实交互）

- 7 个采集状态（`default / text / header-expanded / emotion-picker / pitch-picker / speed-picker / voice-picker`）渲染正常，生产产物（`h5/dist`）逐状态与 dev 渲染对照通过（`h5_dist_smoke.mjs` 23/23）。
- `h5_editor_interactions.mjs`（固定 414×653 DPR2，全部真实控件事件，禁止用 `applyState` 替代）：**49/49 PASS**，覆盖：

| 分组 | 覆盖内容 |
|---|---|
| 输入与清空 | 键盘输入「你好，世界！」得分 6 字；追加英文数字、回车、`insertText` 1000 字（1,017/5,000）、再 4000 字（5,017）；清空按钮清 0 并提示已保存；Ctrl+A Backspace 清空 |
| 字数统计 | 实时计数与千分位；上限截断显示（5,017/5,000 而不截断文本） |
| 情绪选择 | 打开 17 项情绪面板，选择并确认后写入顶部入口；取消/遮罩不生效 |
| 语速 / 语调 | 滚轮与滑动 ±1 档（1.0x→1.2x；语调折行展开后 +2）；确认后写入头部；取消不写回 |
| 发音人 | 54 项列表，搜索过滤「魔云」→ 魔云熙 / 魔云坚 / 魔云熙新；无结果空态提示（本地筛选、不发请求）；确认后写入 b7 |
| 状态保持 | 浏览器后退/前进恢复面板与参数；URL `?state=` 保留；编辑文本保留 |
| 生产业务标记 | 试听(b44)/配音合成(b45)/下载(b47,b48) 标注 `data-simulated`、点击弹出「模拟：离线重建不调用语音合成服务（不扣费、不上传）」提示，零外发请求、不出现 `/api/` 调用 |

## 4. 环境配置（A 离线版 / B 真机测试版）

`env_runtime_test.mjs` **65/65 PASS**：

- build_env 校验与拒绝规则 13 例（生产域名后缀、非 https、主机不在白名单、缺字段、`production=true`、offline 使用 https 等）；
- 真实生成器构建 B 版「受阻」「已配置」两种变体，Node 桩实例化页面：离线版行为与 V19 一致；受阻版所有网络页面给出明确受阻提示且零 `wx.request`；已配置版仅访问白名单 HTTPS，拒绝白名单外地址；`project.config.json` 的 `urlCheck` 随环境切换；
- 生成的小程序包内除 `env.js` 与校验正则/文案外无环回地址硬编码；
- H5 `api.js` 三环境 `resolveApiBase / isAllowedBase / apiRequest` 单元断言（受阻抛 `ENV_BLOCKED`，不回落本地）。

## 5. 同口径视觉回归（V19 基线 vs V20 优化后）

- 34 张原生截图，同设备 / 同视口 / 同 DPR / 同尺寸（尺寸不一致直接判失败、不缩放）：34/34 尺寸一致。
- 强差异（单通道差 > 24 且占比 > 0.50%）仅 1 张：`native_tool__default.png` 0.611%（差异集中于工具页顶部 banner 的二次压缩块效应，平均绝对差 0.552/255）；`native_tool__scrolled.png` 0.395% 未超阈值；其余 0.003%–0.053%（多为状态栏时间小区域）。逐张目视对照（基线 | 优化后 | ×12 差异）确认无可见功能/布局差异。

## 6. 安全门禁与产物

| 项目 | 结果 |
|---|---|
| `scan_secrets.py` | 开发工作区 1162 文件 0 命中；交付目录 1546 文件 0 命中 |
| `media_audit.mjs` | 截图 PNG 文本块 0、敏感模式 0 嫌疑 |
| `release_preflight.py` | `PREFLIGHT_OK_LOCAL_OFFLINE`；开发者工具真实预览主包 806.9 KB ≤ 4096 KB |
| `h5_dist_smoke.mjs` | 直接托管 `h5/dist`（121 文件 39.34 MiB）7 状态对照 + extract/order 无 404：23/23 PASS |

## 7. 干净目录重装重生成验证（Task P1）

在全新临时目录复制 `deliverable_v20` → `npm ci`（h5、verification）→ `build_h5 / build_mp / mp_harness / build_mock` → `npm run build` → 全部验收：

- 生成的小程序 175 文件与开发工作区逐文件 SHA-256 一致；资源优化 103 文件 14.95 MiB → 包体 4.35 MiB；
- 环境 65/65、V18 99/99、V19 44/44、高阶交互 49/49、dist 冒烟 23/23、开发者工具原生 27 状态 PASS / 11 交互 PASS、容器 14/14 与 22/22、集成 PASS、密钥 0 命中。
