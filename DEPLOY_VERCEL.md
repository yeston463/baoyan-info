# 保研信息网（`baoyan-info`）Vercel 免费版部署手册

> **声明**：本文档仅提供完整配置、改造说明与部署步骤；未代你登录任何平台、未执行线上发布。所有真实密钥与连接串仅在各控制台或本地 `.env` 中填写，严禁提交到 Git。

---

## 0. Serverless 兼容性审计结论（已完成代码改造）

部署架构：**Next.js (Vercel Serverless Route Handlers)** + **Neon Postgres（免费版）** + **Upstash Redis REST（免费版）** + **本地定时采集脚本（不部署到 Vercel）**。

| 检查项 | 审计结果 | 已完成改造 |
| --- | --- | --- |
| 常驻进程 / `setInterval` | Next.js 运行时代码**无**常驻进程或定时器 | `backend/app/scheduler.py` 与采集脚本仅留本地运行；[vercel.json](vercel.json) 不配置爬虫 Cron |
| 本地文件系统写入 | Next.js 运行时代码**无** `fs.writeFile` / `mkdir`（仅测试脚本 `scripts/run-tests.mjs` 清理 `.test-dist`） | 运行时零本地落盘 |
| 数据库长连接 | 原 `app/api/*` 仅代理本地 FastAPI，无法在 Vercel 独立运行 | 新增 [@neondatabase/serverless](lib/neon.ts) HTTP 单次请求驱动与 [lib/neon-queries.ts](lib/neon-queries.ts)，零常驻 TCP 连接池，适配 Neon `-pooler` 连接串 |
| Redis 长连接 | 项目未使用 `ioredis`；原后端仅配置 `REDIS_URL` | 新增 [@upstash/redis](lib/redis.ts) HTTP REST 客户端，实现缓存与限流（fail-open），绝无长连接 |
| 数据库迁移工具 | **诚实说明**：本仓库使用 **SQLAlchemy + Alembic**（[backend/alembic/](backend/alembic/)，共 28 张表），**并非 Prisma / Drizzle** | 保留 Alembic 作为唯一表结构真源，禁止另起平行 schema 避免漂移；已在 [backend/app/db.py](backend/app/db.py) 与 [backend/alembic/env.py](backend/alembic/env.py) 自动兼容 Neon 原始 `postgresql://` 协议并在 `-pooler.` 时启用 `NullPool` |
| 后台 RBAC 鉴权 | 原仅在 FastAPI 侧校验会话 | 新增 [lib/server-auth.ts](lib/server-auth.ts)，使用与 `backend/app/auth.py` 字节级一致的 HMAC-SHA256 规则直接校验 Neon `user_session`（无密钥或无权严格返回 `401`/`403`） |

---

## 1. 注册并创建 Neon 免费版 PostgreSQL

1. 访问 [https://neon.tech](https://neon.tech)，使用 GitHub 账号登录并新建免费项目（Project）。
   - **Region**：建议选 `aws-ap-southeast-1`（新加坡）或 `aws-ap-northeast-1`（东京），降低国内访问延迟。
   - **Postgres Version**：选择 `16`（与本地 Compose 16 保持一致）。
2. 进入项目 **Dashboard → Connect**：
   - **复制 Pooled 连接串**（主机名含 `-pooler.`，形如 `postgresql://USER:PASSWORD@ep-xxx-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require`）——这是填到 **Vercel `DATABASE_URL`** 的地址。
   - **取消勾选 Pooled connection，复制 Direct 连接串**（主机名不含 `-pooler.`）——仅用于**本地执行 Alembic 建表迁移**（`DIRECT_DATABASE_URL`）。
3. 注意：本仓库初始迁移会在 PostgreSQL 上执行 `CREATE EXTENSION IF NOT EXISTS pg_trgm`，Neon Postgres 16 原生支持。

---

## 2. 注册并创建 Upstash Redis 免费版

1. 访问 [https://upstash.com](https://upstash.com)，登录并点击 **Create Database**。
   - **Type**：Free / Regional，Region 尽量与 Neon 选同一大区（新加坡或东京）。
2. 创建完成后，进入数据库详情页 **REST API** 卡片（不要复制 `redis://` / `ioredis` 地址）：
   - 复制 **`UPSTASH_REDIS_REST_URL`**（以 `https://` 开头）。
   - 复制 **`UPSTASH_REDIS_REST_TOKEN`**。

---

## 3. 在本地执行数据库迁移与基础数据导入（写到 Neon）

> 本仓库使用 **SQLAlchemy + Alembic**（不是 Prisma / Drizzle）。迁移脚本在 [backend/alembic/](backend/alembic/) 中，务必使用 Neon 的 **Direct（未 pooled）连接串** 执行 DDL 迁移。

### Windows PowerShell（推荐）

```powershell
cd c:\Users\赵航\Desktop\priten\baoyan-info\backend

# 1) 替换为你在 Neon 控制台复制的 Direct 连接串（不含 -pooler.）
$env:DATABASE_URL = 'postgresql://USER:PASSWORD@ep-xxx.ap-southeast-1.aws.neon.tech/neondb?sslmode=require'

# 2) 执行 28 张表结构迁移
.venv\Scripts\alembic.exe upgrade head

# 3) 导入教育部 112/39 基线校名（幂等；生产默认不加 --with-demo-notices）
.venv\Scripts\python.exe -m app.seed

# 4) 导入已核验结构的 7 批院校/学院/推免专栏台账（全部 pending、enabled=false）
foreach ($f in @(
  'seeds\coverage_batch1_highrisk.json',
  'seeds\coverage_batch2_985.json',
  'seeds\coverage_batch3_north_ne.json',
  'seeds\coverage_batch4_east_central.json',
  'seeds\coverage_batch5_south_west.json',
  'seeds\coverage_batch6_subportals.json',
  'seeds\coverage_batch7_colleges.json'
)) {
  .venv\Scripts\python.exe -m app.coverage_import $f
}
```

### macOS / Linux Bash

```bash
cd baoyan-info/backend
export DATABASE_URL='postgresql://USER:PASSWORD@ep-xxx.ap-southeast-1.aws.neon.tech/neondb?sslmode=require'

.venv/bin/alembic upgrade head
.venv/bin/python -m app.seed
for f in seeds/coverage_batch{1_highrisk,2_985,3_north_ne,4_east_central,5_south_west,6_subportals,7_colleges}.json; do
  .venv/bin/python -m app.coverage_import "$f"
done
```

> **提示**：如想先确认表结构而不写入，可给 `coverage_import` 加 `--dry-run`。迁移完成后可再跑一次 `python -m app.coverage_import seeds/coverage_batch7_colleges.json` 校验完全幂等（`unitsCreated: 0, sourcesCreated: 0`）。

---

## 4. 注册 Vercel 并导入私有 GitHub 仓库

1. 访问 [https://vercel.com](https://vercel.com)，用 GitHub 登录。
2. 点击 **Add New → Project**，授权访问私有仓库 **`yeston463/baoyan-info`** 并点击 **Import**。
3. 构建设置（`vercel.json` 已声明框架为 Next.js，保持默认即可）：
   - **Framework Preset**：`Next.js`
   - **Root Directory**：`.`（根目录，**不要**选 `backend`）
   - **Install Command**：`npm ci`
   - **Build Command**：`npm run build`
   - **Output Directory**：默认（`.next`）
   - **Node.js Version**：`22.x`（Project Settings → General → Node.js Version）
4. 先**不要**点 Deploy，进入下一步填写环境变量。

---

## 5. Vercel 后台环境变量完整清单

在 Vercel 项目 **Settings → Environment Variables** 逐项添加（参见 [.env.example](.env.example)）：

| 变量名 | 必填 | 来源 / 生成方式 | 作用范围 | 说明 |
| --- | --- | --- | --- | --- |
| `DATABASE_URL` | **是** | Neon 控制台 → Connect → **Pooled** 连接串（含 `-pooler.`） | Production / Preview | Next.js `@neondatabase/serverless` HTTP 驱动连接池地址 |
| `UPSTASH_REDIS_REST_URL` | **是** | Upstash 控制台 → Redis → REST API | Production / Preview | HTTP REST 缓存与限流端点 |
| `UPSTASH_REDIS_REST_TOKEN` | **是** | Upstash 控制台 → Redis → REST API | Production / Preview | 与 REST URL 配对的访问令牌 |
| `SESSION_SECRET` | **是** | 本地执行 `openssl rand -hex 32`（或 PowerShell `[Convert]::ToHexString((1..32 | ForEach-Object { Get-Random -Max 256 }))`） | Production / Preview | 与本地管理脚本一致的会话 HMAC 密钥，切勿用默认值 |
| `APP_ENV` | 推荐 | 固定填写 `production` | Production | 标识运行环境 |
| `APP_BASE_URL` | 推荐 | 绑定的域名（如 `https://baoyan.yourdomain.com`） | Production | 站点绝对地址基准 |
| `SESSION_COOKIE_NAME` | 可选 | 默认 `baoyan_session` | Production / Preview | 会话 Cookie 名 |
| `TZ` | 推荐 | 固定填写 `Asia/Shanghai` | Production / Preview | 北京时间口径 |

**不要填到 Vercel 的变量**：
- `DIRECT_DATABASE_URL`（仅本地跑 Alembic 迁移用）
- `API_BASE_URL`（仅本地 Docker Compose 代理 FastAPI 用；**不填时 Next Route Handlers 直接走 Neon**）
- `REDIS_URL` / `OBJECT_STORAGE_*` / `SMTP_*`（仅本地 Docker Compose / worker 用）

填完后回到 Deployments 点击 **Deploy**。

---

## 6. 绑定自定义域名

1. 在 Vercel 项目 **Settings → Domains** 输入你的域名（例如 `baoyan.example.com`）。
2. 按 Vercel 页面提示前往域名服务商（Cloudflare / 阿里云 / 腾讯云）添加 DNS 记录：
   - 子域名（如 `baoyan`）：添加 `CNAME` → `cname.vercel-dns.com`（若使用 Cloudflare，首次签发证书时建议先设为“仅 DNS / 灰色云朵”）。
   - 根域名（`@`）：添加 `A` → `76.76.21.21`（以 Vercel 控制台实际展示值为准）。
3. 等待 SSL 状态变为 **Valid Configuration**。
4. 将 Vercel 环境变量 `APP_BASE_URL` 更新为 `https://你的域名`，触发一次 Redeploy 使其生效。

---

## 7. 本地定时跑采集脚本（不部署到 Vercel，结果写入 Neon）

> 采集脚本（[backend/app/shadow_pilot.py](backend/app/shadow_pilot.py)）严格保持 `verify=True`、`source_verified=False`、`shadow_mode=True`：只抓公开 `.edu.cn` 页面写入 Neon 的 `source_document`、`document_version`、`review_task`、`source_check` 与 `audit_log`，**绝不**自动启用采集或发布未核验日期。

### 手动试跑一次（PowerShell）

```powershell
cd c:\Users\赵航\Desktop\priten\baoyan-info\backend
$env:DATABASE_URL = 'postgresql://USER:PASSWORD@ep-xxx-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require'
$env:DB_POOL_MODE = 'null'
.venv\Scripts\python.exe -m app.shadow_pilot --max-schools 20 --max-notices-per-school 3
```

### Windows 任务计划程序（每天定时跑一次）

1. 在本地新建非入库脚本 `C:\baoyan-jobs\run-shadow-pilot.ps1`（权限仅本人可读，**不要放进 Git 仓库**）：
   ```powershell
   $env:DATABASE_URL = '<粘贴 Neon pooled 连接串>'
   $env:DB_POOL_MODE = 'null'
   Set-Location 'c:\Users\赵航\Desktop\priten\baoyan-info\backend'
   & '.venv\Scripts\python.exe' -m app.shadow_pilot --max-schools 25 --max-notices-per-school 3 |
     Out-File -Append -Encoding utf8 'C:\baoyan-jobs\shadow-pilot.log'
   ```
2. 打开「任务计划程序 → 创建基本任务」：触发器选“每天”，操作选“启动程序”：
   - 程序：`powershell.exe`
   - 参数：`-NoProfile -ExecutionPolicy Bypass -File "C:\baoyan-jobs\run-shadow-pilot.ps1"`

### macOS / Linux Cron（每天北京时间 08:30）

```cron
30 8 * * * cd /path/to/baoyan-info/backend && DB_POOL_MODE=null DATABASE_URL='postgresql://...' .venv/bin/python -m app.shadow_pilot --max-schools 25 --max-notices-per-school 3 >> /tmp/baoyan-shadow.log 2>&1
```

> 采集完成后，若需让 Vercel 上的 `/coverage`、`/shadow-candidates` 立即反映新数据，最长等待 Upstash 缓存 TTL（60–120 秒）自动失效即可。

---

## 8. 上线后验证清单

逐项打开你的正式域名（下文用 `$SITE` 表示）确认：

- [ ] **健康检查**：访问 `$SITE/api/health`，返回 HTTP `200`，且 `"database": "ok"`、`"redis": "ok"`、`"runtime": "nextjs-serverless"`。
- [ ] **首页 `/`**：顶部统计自动从静态切为实时 Neon 数据（`112` 所高校 / `2,843` 个候选二级学院 / `143` 条推免专栏）；搜索 `清华 计算机` 直接返回真实 `.edu.cn` 院系入口。
- [ ] **覆盖清册 `/coverage`**：顶部显示绿底「实时数据库已接入」，筛选 **`待人工核查 (17)`** 命中 17 所高校，打开 **`003 清华大学`** 抽屉展示 `89` 个二级单元与 `3` 条推免专栏；`已验收并启用来源` 仍为 **`0 / 待核定`**（绝不虚标 `100%`）。
- [ ] **官网试跑页签**：本地跑完 `shadow_pilot` 后，首页切换 `官网试跑` 页签可见真实待复核标题，且不含任何 `suspected_pii` 内容。
- [ ] **Upstash 缓存生效**：连续请求两次 `$SITE/api/coverage`，检查响应头 `X-Cache` 从 `MISS` 变为 `HIT`。
- [ ] **权限隔离**：未带令牌访问 `$SITE/api/admin/sources` 和 `$SITE/api/admin/review-tasks`，均必须返回 HTTP **`401`**；带普通学生令牌必须返回 **`403`**。
- [ ] **移动端适配**：手机宽度 `360px` 打开 `/coverage` 抽屉，长 `.edu.cn` URL 正常换行，无横向滚动条。
- [ ] **Git 安全核查**：确认仓库内无 `.env`、无真实 `DATABASE_URL`、无 `UPSTASH_REDIS_REST_TOKEN`、无 `SESSION_SECRET`。

---

## 9. 常见问题与免费版注意事项

1. **Neon 免费版冷启动**：空闲约 5 分钟后计算节点会挂起，首个请求可能多出 1–3 秒延迟，属正常现象。
2. **Alembic 报错连不上或 DDL 挂起**：检查是否误用了含 `-pooler.` 的地址；迁移请务必使用 **Direct** URL。
3. **采集脚本报错 `psycopg2` 缺失**：确保使用最新代码（[backend/app/db.py](backend/app/db.py) 已自动将 `postgresql://` 规范化为 `postgresql+psycopg://`）。
4. **需要回滚**：在 Vercel → Deployments 找到上一个可用构建点击 **Promote to Production** 即可秒级回滚前端与 API 路由；数据库结构变更遵循 Alembic 向后兼容原则。
5. **当前仍不做的事**：不要在未完成 `docs/acceptance.md` A01–A06 验收前把 `official_source.enabled` 改成 `true`，不要在 Vercel 开启全网爬虫定时任务。
