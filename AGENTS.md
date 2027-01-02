# AGENTS.md

## 项目概述
本仓库是 [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)（简称 CPA）的管理面板。
- 基于 CPA 8.0 全新推出的 **Management API v8** 规范进行构建与通信（基础路由：`/v8/management`）。
- 面板专为 CPA 8.0 / v8 配置体系设计，**不向后兼容 `/v0/management`**。
- 文档在线地址：https://help.router-for.me/ （v8 API 文档：`/management/apiv8`，v8 配置选项：`/configuration/options`）
- 文档仓库：https://github.com/router-for-me/CLIProxyAPIDocs
- 官方面板仓库参考：https://github.com/router-for-me/Cli-Proxy-API-Management-Center

## 技术栈与工程规范
- **开发与构建**：pnpm + Vite + React 19 + TypeScript + Tailwind CSS
- **代码规范与格式化**：Biome 统一格式化与代码检查（启用 `css.parser.tailwindDirectives`、`linter.domains.tailwind`，并开启 `noTailwindRawColors`、`useTailwindShorthandClasses`、`useSortedClasses`，覆盖含 `src/components/ui/**` 在内的全部源码）
- **组件与交互**：
  - 采用标准 ShadcnUI 风格和主题 CSS 变量（Token 驱动，支持深浅色模式），圆角与间距保持原生体系（`rounded-md`/`rounded-lg`），禁止大面积阴影与模板化卡片边框。
  - 图标使用 Lucide React 与 SVG，严禁表情符号充当图标，brand 图标使用 simple icons。
  - 响应式设计完备（全面覆盖移动端到桌面端断点），hover、active 等行为和无障碍语义完整（ARIA 属性、Tab 键盘导航、焦点可达）。
  - 长列表统一提供合理的分页（Pagination）或轻量定位机制，避免页面过长与冗余重绘。

## 架构与核心规范（API v8）
1. **API 前缀与请求约定**：
   - 管理端点统一使用 `/v8/management/*`。
   - 所有已认证的写入请求直接发送目标值或结构，不得使用旧版的 `{ "value": ... }` 包装；PUT 整体替换节点，PATCH 做深度合并。
   - 客户端 API 密钥统一使用 `/v8/management/config/access/api-keys`（`access.api-keys`），区分于上游服务提供商分组 `api-keys.<provider>`。
2. **凭据管理**：
   - OAuth 与认证文件通过 `/v8/management/credentials*` 接口统一操作（包括列出、上传、删除、下载与状态更新）。
   - 冷却状态与重置走 `/v8/management/routing/cooldown/reset`；释放会话亲和绑定走 `DELETE /v8/management/routing/session-affinity`（支持 `session_id` 或 `auth_index`/`name`）；静态模型目录读取走 `/v8/management/routing/model-definitions/:channel`，即时刷新走 `POST /v8/management/routing/model-definitions/refresh`（支持 `{ include_plugins: true }` 或 `{ plugin_id }` 同步刷新插件模型）。
   - 凭据列表的 `oauth_provider` 表示多入口插件实际登录的入口；内置提供商与单入口凭据不返回，展示与筛选时按入口识别。Claude OAuth 凭据在 v8 下还会按需返回 `organization_type` / `rate_limit_tier`，并在遇到 `account_on_hold` 时以 `disabled` + `status_message` / `refresh_error.code` 暴露停用原因。
   - 续期异常读取 `requires_sign_in` / `renewal_state` / `recovery_stage`，需要重新登录不等于当前 access token 已不可用。全部内置 OAuth 提供商（Claude、Codex、Antigravity、Google AI Ultra、Kimi、Kimi.ai、xAI、Devin、Copilot、Meta）的定向恢复复用 OAuth 流程并携带 `auth_index`（无索引时用 `name`）；`POST /v8/management/credentials/verify` 只在用户确认后触发真实推理，成功不能视为自动续期验证通过。
3. **插件管理**：
   - 插件列表、商店与安装统一走 `/v8/management/plugins*`；单个启用插件的模型注册刷新走 `POST /v8/management/plugins/:id/models/refresh`；插件个性化配置走 `/v8/management/config/plugins/configs/<id>`；`GET /v8/management/plugins` 返回运行时 `fused`、`artifact_sha256`、`runtime_generation` 与活跃 `management_routes`。
   - `GET /plugins` 返回的名称、图标、菜单与配置字段经后端 `html.EscapeString` 处理，统一在 `src/lib/plugins.ts` 的 `fetchPlugins` 里还原一次，页面不得直接调用该接口拿原始数据。
4. **前端数据约定**（`src/lib/api.ts`）：
   - 配置读取统一走 `configQuery`（`GET /config` 单一缓存，`CONFIG_KEY = ["config"]`），各页面用 `select` 取子树；任何配置写入后 invalidate `CONFIG_KEY`。
   - 读后写（read-modify-write）场景只把 404 视为空值（`orNotFound`），其它错误照常抛出，禁止吞错后整体覆盖写。
   - 按服务端错误码分支用 `ApiError.code`；自带错误提示的 mutation 设置 `meta: { quiet: true }`，避免重复 toast。
5. **设计理念**：
   - 遵循 KISS、YAGNI 与 Fail-Fast，纯原生实现，简洁高效，坚决移除废弃代码与冗余兼容垫片。
