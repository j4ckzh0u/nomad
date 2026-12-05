# webadmin — Nomad 企业级管理平台

独立二进制的多集群 Nomad 管理平台：自有账号体系 + RBAC + 审计，内嵌 React UI。

## 架构

```
Browser ──HTTP──> webadmin (Go 单二进制)
                     ├── SQLite (账号/会话/RBAC/审计/集群配置)
                     ├── 内嵌 React SPA (go:embed)
                     └── /api/v1/clusters/:cid/proxy/v1/* ──> Nomad HTTP API
                            (注入服务端保存的 token，按路径做 RBAC 鉴权 + 审计)
```

- 后端：Go + chi + modernc.org/sqlite（纯 Go，无 CGO）
- 前端：React 18 + TypeScript + Vite + Ant Design 5（`ui/`，构建产物 embed 进二进制）
- Nomad token 只存服务端（AES-256-GCM 加密落库），永不下发浏览器

## 构建

```sh
# 1. 构建前端（产物输出到 internal/web/dist，由 go:embed 打包）
cd webadmin/ui && pnpm install && pnpm build && cd ..

# 2. 构建二进制（在 webadmin/ 目录，replace 指向 ../api）
go build -o webadmin ./cmd/webadmin
```

## 运行

```sh
WEBADMIN_ADMIN_PASSWORD='change-me-please' \
WEBADMIN_ADDR=':8443' \
./webadmin -data-dir /var/lib/webadmin
```

| 参数 / 环境变量 | 默认 | 说明 |
|---|---|---|
| `-addr` / `WEBADMIN_ADDR` | `:8080` | 监听地址 |
| `-data-dir` / `WEBADMIN_DATA_DIR` | `./data` | SQLite + token.key 所在目录 |
| `-admin-username` / `WEBADMIN_ADMIN_USERNAME` | `admin` | 首个管理员用户名（仅空库时生效） |
| `-admin-password` / `WEBADMIN_ADMIN_PASSWORD` | — | 首个管理员密码；**不设置则用 `admin` 并打 WARNING** |
| `-secure-cookies` / `WEBADMIN_SECURE_COOKIES` | 关 | HTTPS 反代后开 Secure cookie |
| `-trust-proxy` / `WEBADMIN_TRUST_PROXY` | 关 | 仅当所有流量都经过前置反代时开启；此时信任 `X-Forwarded-For` 取真实客户端 IP（限流与审计按此 IP 记录）。直连暴露时切勿开启，否则客户端可伪造 IP 绕过限流 |
| `-max-login-fails` / `WEBADMIN_MAX_LOGIN_FAILS` | `5` | 每 IP 5 分钟内失败次数上限，`0` 关闭 |
| `WEBADMIN_TOKEN_KEY` | 自动生成 | 64 位 hex 或任意口令；不设则在 data-dir 生成 `token.key`（0600） |
| `WEBADMIN_BASE_URL` | 自动探测 | webadmin 的外部 URL（如 `https://wa.example.com`），OIDC 回调地址依赖它；反代后必设 |

首次启动空库时创建 admin 用户并授予 `admin` 角色。之后所有用户/角色/集群在 UI 中管理。

## SSO / OIDC

支持任意标准 OIDC provider：Keycloak、Auth0、Dex、Authentik、Okta、Azure AD、Google Workspace、自建 provider 等。在 **SSO** 页面配置：

- Issuer URL（`/.well-known/openid-configuration` 的基址）、Client ID/Secret
- 回调地址自动生成：`{base}/api/v1/auth/oidc/callback`，在 provider 后台登记
- 用户解析顺序：已链接身份 (`sub`) → 用户名匹配（自动建立链接）→ 自动创建（可选）
- 可选：邮箱域名白名单、IdP 组 → admin 角色映射、自动注册默认角色
- Client Secret 使用与集群 token 相同的 AES-256-GCM 加密落库

登录页在 SSO 启用后自动出现 "Sign in with SSO" 按钮；失败会跳回登录页并显示原因。

## 上线检查清单

- [ ] 设置 `WEBADMIN_ADMIN_PASSWORD`（否则默认密码 `admin`）
- [ ] HTTPS 反代（Caddy/Nginx）终结 TLS，`WEBADMIN_SECURE_COOKIES=1`
- [ ] 所有流量走反代时设 `WEBADMIN_TRUST_PROXY=1`（限流和审计按真实客户端 IP 生效）；同时设 `WEBADMIN_BASE_URL`（OIDC 回调依赖）
- [ ] 备份 `data-dir`（SQLite + token.key 一起备份，否则集群 token 无法解密）
- [ ] 如需固定加密密钥，设置 `WEBADMIN_TOKEN_KEY` 并妥善保管
- [ ] 防火墙只放行管理端口；webadmin 本身不暴露 Nomad token

## RBAC 模型

- 角色：`admin`（全部）、`operator`（集群读写 + 负载/节点/部署/存储/ACL/变量/命名空间/配额）、`viewer`（只读）
- 授权维度：全局或指定集群（`cluster_id`）
- 代理按 Nomad API 路径映射 `resource:action`，GET/HEAD=read，其余=write；细粒度动作：`job:scale/stop/dispatch/purge`、`alloc:logs/exec/stop`、`node:drain`、`deploy:promote/pause/fail`
- 未显式映射的端点归入 `cluster:read/write`（viewer 只读、operator 可写）

## 功能页面

Dashboard、集群管理（增删改/健康检查/TLS+token）、Jobs（HCL 编辑器/Scale/Dispatch/Deregister/Purge/详情）、Allocations（日志流/文件浏览/**Web 终端 exec**，xterm.js over websocket）、Deployments、Evaluations、Nodes（drain/eligibility）、Namespaces、Node Pools、Quotas、Variables、Storage（CSI/Host Volumes 注册与注销/Claims/Snapshots）、Services、ACL、Sentinel、Operator（Autopilot 开关/Raft/Scheduler/Keyring/Utilization）、Metrics（Prometheus）、Users+RBAC、Audit。

Enterprise-only 端点（Sentinel 等）在 CE 集群上自动降级提示。

## 测试

```sh
cd webadmin && go test ./...   # 单元测试（store 加密、auth 限流、RBAC 映射）
cd webadmin/ui && pnpm build   # 前端类型检查 + 构建
```
