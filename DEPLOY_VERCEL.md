# 保研信息网（`baoyan-info`）Vercel 公网部署手册

线上生产地址：**https://baoyan-info.meoy.top/**（备用默认域名：`https://baoyan-info.vercel.app/`）

> 架构采用 **Next.js（Vercel Serverless）+ Neon PostgreSQL（HTTP 无长连接）+ Upstash Redis REST + GitHub Actions 定时合规巡检**。同时保留仓内全量静态快照（431 所院校与 430 枚本地校徽），即使断库仍可正常访问首页导航与本地申请工作台。

---

## 1. Vercel 环境变量清单

在 Vercel 控制台 **Project Settings → Environment Variables** 中配置以下变量（严禁将真实密钥提交到 Git）：

| 变量名 | 作用域 | 是否暴露给浏览器 | 来源与用途 |
| --- | --- | --- | --- |
| `DATABASE_URL` | Production / Preview | 否（仅服务端） | Neon 控制台 **Pooled** 连接串，供 Route Handlers 使用 |
| `UPSTASH_REDIS_REST_URL`（或 `KV_REST_API_URL`） | Production / Preview | 否（仅服务端） | Upstash / Vercel KV REST 地址（不要用 `ioredis`） |
| `UPSTASH_REDIS_REST_TOKEN`（或 `KV_REST_API_TOKEN`） | Production / Preview | 否（仅服务端） | Upstash / Vercel KV REST 令牌，用于缓存与限流 |
| `NEXT_PUBLIC_DATA_MODE` | Production | 是 | 设为 `live` 启用 Neon 实时检索、动态监测与云同步 |
| `ADMIN_TOKEN` | Production / Preview | **严禁加 `NEXT_PUBLIC_`** | 管理员后台 `/admin` 口令（建议 `openssl rand -hex 24`）。未配置时所有 `/api/admin/*` 接口默认锁定返回 `403` |
| `SESSION_SECRET` | Production / Preview | 否（仅服务端） | 64 位十六进制随机串，用于后端会话签名 |

---

## 2. 数据库迁移（向后兼容增量迁移）

使用 Neon **Direct（非 Pooled）** 连接串在本地执行：

```powershell
cd backend
$env:DATABASE_URL = '<Neon Direct 连接串>'
.venv\Scripts\alembic.exe upgrade head
```

当前最新迁移版本：`b5p0p1sync01`（已包含 `link_feedback`、`follow_sync_space`、`official_channel_meta`、`source_feed_update`，以及基线 `audit_log`、`institution`、`academic_unit`、`official_source`；本轮工作台、后台审核与动态联动升级复用已有表结构，**无需额外破坏性表变更**）。

---

## 3. 主要路由与 API

- `/`：431 所高校与院所导航、10,124 条院系/推免专栏跨校秒搜
- `/schools/[id]`：431 个静态预渲染独立院校详情页
- `/saved`：五视图保研申请工作台（总览/表格/看板/月历/卡片）、横向对比、静态 `.ics` 导出、UTF-8 BOM `.csv` 导出、免注册云同步
- `/updates`：官网公开动态监测、未读跟踪、一键加入工作台与官方渠道完整度统计
- `/admin`：服务端 `ADMIN_TOKEN` + `HttpOnly` 会话保护的后台控制台（数据概览 / 纠错审核 / 渠道维护 / 监测管理）
- `/api/sync`、`/api/sync/[code]`：免注册跨端云同步（支持 `expectedVersion` 乐观锁 `409`、轮换新码 `POST`、彻底删除 `DELETE`）
- `/api/admin/auth`、`/api/admin/overview`、`/api/admin/feedback`、`/api/admin/feedback/[id]`、`/api/admin/channels`：后台鉴权与审核接口
- `/api/channels/[id]`、`/api/channels/summary`、`/api/updates`、`/api/feedback`、`/api/health`

---

## 4. 定时巡检工作流（GitHub Actions）

- [`.github/workflows/feed-watch.yml`](.github/workflows/feed-watch.yml)：每 12 小时巡检允许公开访问的官网研招页，仅记录新公告标题与原文链接（绝不提取截止日期，遇 WAF 站点直接跳过）。需在 GitHub Repo Secrets 配置 `DATABASE_URL`（Direct 或 Pooled）。
- [`.github/workflows/link-audit.yml`](.github/workflows/link-audit.yml)：每月 1 号礼貌 `HEAD` 审计 431 个校级入口并输出报告。

---

## 5. 上线后验收清单

- [ ] `/api/health` 返回 `200`，Neon 与 Upstash 均显示可用。
- [ ] 未登录访问 `/api/admin/feedback`、`/api/admin/overview`、`/api/admin/channels` 返回 `401`（已配 `ADMIN_TOKEN`）或 `403`（未配 `ADMIN_TOKEN`）；前端静态资源不包含任何 `ADMIN_TOKEN`。
- [ ] `/saved` 五视图切换、刷新记忆、自定义添加、多批次、自定义材料、横向对比、静态 `.ics` 与 `.csv` 导出均无报错。
- [ ] `/updates` 支持 7 个筛选标签、已读同步导航红点、一键加入申请工作台及渠道完整度展开。
- [ ] `360px` 手机视口下 `/`、`/saved`、`/updates`、`/admin` 均保持 `0px` 页面级横向溢出。
