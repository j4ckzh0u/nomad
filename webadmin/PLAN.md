# webadmin — Nomad 企业级管理平台

## 定位

独立部署的 Web 管理平台，统一管理一个或多个 Nomad 集群的全生命周期：
集群、负载（jobs/allocations/deployments）、存储（CSI/host volumes/volumes/claims）、
网络（services/consul）、平台资源（namespaces/node pools/quotas/variables/ACL/sentinel）。

与官方 `ui/`（Ember，基础 CRUD）和第三方工具（Caravan、hashi-ui、ovoo）的差异：

- **多集群原生**：集群注册表 + 切换器 + 聚合视图，而非单集群工具
- **平台自建账号 + RBAC**：独立用户体系，权限映射到 Nomad ACL token
- **全生命周期**：不只读监控，覆盖 run/stop/purge/scale/dispatch/drain/snapshot/ACL 变更
- **审计**：所有管理操作落审计日志

## 技术选型（已对齐）

| 层 | 选型 | 理由 |
| --- | --- | --- |
| 后端 | Go，chi router，SQLite (modernc.org/sqlite 纯 Go) | 与仓库同语言；`api/` 包直接复用；纯 Go 免 cgo |
| 前端 | React 18 + TS + Vite + Ant Design 5 + TanStack Query + zustand | 企业级 admin 表格/表单生态最成熟 |
| 部署 | 单二进制，`go:embed` 内嵌前端 dist | 对齐 Caravan 形态，任意机器可跑 |
| 实时 | WebSocket（日志 tail）+ 轮询（状态） | 日志走 WS 代理 Nomad 流式端点 |
| 认证 | 平台 session（httpOnly cookie + bcrypt）+ RBAC | MVP 不接 OIDC，预留接口 |

## 仓库结构

```
webadmin/
  PLAN.md                  ← 本文件
  go.mod                   ← module github.com/hashicorp/nomad/webadmin
  cmd/webadmin/main.go
  internal/
    config/                ← 配置加载（env + flags）
    store/                 ← SQLite：schema、migrations、repositories
    auth/                  ← 用户、session、RBAC middleware
    nomad/                 ← 集群注册表、api.Client 池、token 管理
    audit/                 ← 审计日志写入与查询
    api/                   ← HTTP handlers（REST + WS）
  web/                     ← React 前端（Vite）
    src/
      api/                 ← 后端 API client
      pages/               ← dashboard/clusters/jobs/allocations/nodes/...
      components/
```

`go.mod` 通过 `replace github.com/hashicorp/nomad/api => ../api` 复用仓库 api 包。

## 数据模型（SQLite）

- `users` — id, username, password_hash(bcrypt), display_name, status, created_at
- `sessions` — token_hash, user_id, expires_at, ip, ua
- `clusters` — id, name, description, nomad_addr, region, ca_cert, verify_tls, status
- `cluster_credentials` — cluster_id, nomad_token, scope_note
- `roles` — id, name, description
- `permissions` — resource:action 资源权限点
- `role_permissions` — role_id, permission_id
- `user_roles` — user_id, role_id, cluster_id(可空=全局)
- `audit_logs` — id, user_id, cluster_id, action, target, detail_json, ip, created_at

RBAC 权限点：`cluster:read/write/delete`、`job:read/write/stop/purge/scale/dispatch`、
`alloc:read/logs/exec/restart/stop`、`node:read/drain`、`deploy:read/promote/pause/fail`、
`storage:read/write`、`acl:read/write`、`var:read/write`、`ns:read/write`、`admin:*`。

角色预设：admin（全权限）、operator（除 ACL 用户管理外全写）、viewer（只读）。

## API 面（后端 `/api/v1`）

- `POST /auth/login|logout`，`GET /auth/me`；用户管理 `GET|POST /users`（admin）
- `GET|POST /clusters`，`GET|PUT|DELETE /clusters/:id`，`GET /clusters/:id/health`
- 资源代理统一 `/clusters/:cid/<resource>`：jobs、allocs(+logs WS)、deployments、nodes、evaluations、events、namespaces、node-pools、quotas、variables、volumes、volume-claims、services、host-volumes、acl/*、sentinel/*、operator/*
- `GET /audit`

写操作全部过 RBAC + audit 落库；读操作过 `*:read`。

## 前端页面（MVP → 完整）

- 登录/用户管理
- 集群管理：列表/添加/健康检查/切换器（顶栏全局）
- Dashboard：leader、raft、节点/job/alloc 计数、调度队列、最近事件
- Jobs：列表/详情/HCL 编辑器/新建/stop/purge/scale/dispatch/periodic
- Allocations：状态、logs WS tail、restart/stop/signal、文件浏览
- Deployments：promote/pause/fail
- Nodes：drain/eligibility
- 存储：CSI volumes、claims、host volumes、snapshots
- 网络：services、host networks、consul 状态
- 平台资源：namespaces、node pools、quotas、variables、ACL、sentinel
- 审计日志

## 分期

- **P0 骨架**：go.mod、嵌入式二进制、登录/session、clusters CRUD、proxy 透传、React 脚手架 + 登录页 + 集群切换器
- **P1 核心负载**：dashboard、jobs CRUD/HCL、allocations+logs、deployments、nodes+drain
- **P2 平台资源**：namespaces/node pools/quotas/variables/ACL/sentinel、storage、network
- **P3 企业化**：审计页、多集群聚合、快照备份/恢复、OIDC、RBAC 打磨

## 安全注意

- Nomad token 服务端保管（`cluster_credentials`），前端永不接触；权限 = 平台 RBAC ∩ 集群 token 能力
- 写操作记 audit；登录失败限流；session 过期；生产部署强制 HTTPS 反代
- 前端 dist 经 go:embed，单二进制分发

## 验证方式

- `go build ./...` + `go vet`；前端 `pnpm build` + `pnpm lint`
- 端到端：本地起 webadmin + 现有集群（192.168.3.164:4646 server + 安卓 client），走查登录→加集群→dashboard→job 生命周期→日志
- 页面/API 改动按回归测试准则做浏览器点击回归

## Git 管理

- 分支：`feat/webadmin`（当前分支，基于 main 最新）
- 提交粒度：骨架 / auth+store / 集群代理 / 各资源模块 / 前端页面 分次提交
- 不推送到 fork main，PR 或直接合并由用户决定

## 开放问题（开发中确认）

- 多集群下资源 API 必须带 cluster 上下文，前端禁止裸调
- exec/fs/logs 的 WS 代理需处理 Nomad chunked 流式响应
- ENT-only API（operator/ent）在 CE 集群上会 4xx，前端需降级展示
- `api/` 包的 Contexts 适合静态多集群配置，本项目自建 cluster registry 替代
<|end_message|><|message_model|>exec<|content_invoke_tool_json|>{