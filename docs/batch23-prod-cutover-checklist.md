# Batch 23 / 23E 生产环境迁移与平滑切换清单（未执行）

> **重要声明**：以下全部生产操作在本次开发中**均未执行**。本轮所有迁移、回填、回滚、项目发布、下架、版本恢复、事务故障注入、角色越权验证与 Playwright 全流程联调均在本地隔离 PostgreSQL 18.3（`127.0.0.1:55432/baoyan_test_23e`）与 SQLite 隔离环境中完成。**未修改生产 Neon、未执行生产回填/种子、未修改线上密钥、未推送生产 `main` 分支。**

## 一、环境变量与开关清单（未修改线上配置）

| 变量名 | 用途 | 备注 |
|---|---|---|
| `ADMIN_TOKEN` | 超级管理员口令 | 仅 Vercel 服务端环境变量，**严禁 `NEXT_PUBLIC_`** |
| `ADMIN_OPERATORS_JSON` | 可选：具名 `viewer`/`editor`/`admin` 列表 | 仅保存 `tokenSha256`（64 位小写 hex），不保存明文口令 |
| `ADMIN_SESSION_SECRET` | 可选：独立 Cookie HMAC 签名密钥 | 未设时回退使用 `ADMIN_TOKEN` |
| `PROGRAMS_READ_MODE` | 统一招生项目读取开关（`lib/program-repository.ts`） | `static`（默认，零变化）/ `shadow`（影子对比，学生端仍读静态 JSON）/ `db`（数据库已发布版本权威读取） |
| `PROGRAMS_STRICT_DB` | 可选：`1` 时断库返回 `paused_outage` | 宁可暂停展示也不回退旧快照 |
| `PROGRAMS_MAX_SNAPSHOT_AGE_HOURS` | 可选：断库回退快照最大允许年龄（小时） | 超期返回 `paused_stale`，防止过期快照复活已下架项目 |
| `NEON_LOCAL_HTTP_ENDPOINT` | **仅限本地/CI 测试** | 指向 `backend/scripts/neon_http_shim.py`；生产环境**严禁设置** |

## 二、Batch 23E 已修复的关键上线阻断项

1. **统一读取服务（`8619aa2`）**：`app/programs/page.tsx`、`app/programs/[id]/page.tsx`、`app/saved/page.tsx`、`app/sitemap.ts`、`app/api/programs/route.ts` 全部通过 `lib/program-repository.ts` 严格遵循 `PROGRAMS_READ_MODE`。
2. **单语句原子事务（`a04f70e`）**：`publish`、`restore`、`unpublish`、`programs` POST、`programs/[id]` PATCH、`quality-report` POST 均合并为单条 PostgreSQL CTE（使用互不相交的 `DELETE ... NOT (article_url = ANY($urls::text[]))` 与 `INSERT ... jsonb_to_recordset(...) ON CONFLICT DO UPDATE`），`audit_log` 同事务写入，缓存/ISR 刷新在提交后 fail-open 执行。
3. **真实 PostgreSQL CI 与本地适配器（`752bd85`）**：`.github/workflows/ci.yml` 新增 `postgres:16` service 任务，实测空库/旧库升级、降级再升级、102 项目幂等种子、409 并发冲突与触发器故障零半写回滚。
4. **真实数据库联调修复（`6029ead`）**：
   - 修复 `app/programs/[id]/page.tsx` 在 Next.js 16 下 `generateStaticParams + connection()` 触发 `DYNAMIC_SERVER_USAGE (500)`（改为 `export const dynamic = "force-dynamic"` + `dynamicParams = true`）；
   - 修复 `app/api/admin/overview/route.ts` 不存在的 `discovery_method` 字段（改为真实列名 `data_source_mode`）；
   - 修复 `overview` / `audit-logs` / `feedback` 接口返回 `Date` 对象及前端 `.replace("T", " ")` 破坏 `"Thu Dec..."` 的时间戳显示（统一 ISO 输出与格式化）；
   - 扩容 `neon_http_shim.py` 并发等待队列至 `128`，避免 `/api/admin/overview` 并发 9 个 `Promise.all` 请求触发 `ECONNREFUSED`。
5. **快照过期与缓存一致性（`13bc2aa`）**：补齐 `paused_stale` 过期快照保护与 `tests/batch23e5.test.ts`（完全一致、#103 新增、正式修改、下架断库、过期/损坏快照、Redis 不可用、断库重连、PWA `baoyan-info-v3` 与 sitemap/SEO）。

## 三、备份与回滚前提（未执行）

1. 在 Neon 控制台对生产分支创建时间点快照 / Branch 备份（例如 `backup-before-batch23`）。
2. 在独立目录导出只读 `source_feed_update` 与 `audit_log` 备份，校验 SHA-256。
3. 紧急回滚条件：
   - 任意 Alembic 迁移失败；
   - `shadow` 模式出现意外 `onlyInStatic` / `fieldMismatches` / `linkMismatches` 或草稿泄露；
   - 公开页面 5xx 升高或 `/programs/[id]` 出现未预期 404；
   - **紧急开关回滚**：将 `PROGRAMS_READ_MODE` 切回 `static`（确保仓库快照 `unpublishedIds` 与 DB 已下架集合同步）并触发 Vercel redeploy。

## 四、迁移与种子执行顺序（未执行，需人工授权）

```bash
cd backend
export DATABASE_URL="postgresql://..."  # Neon 非 pooled 直连

# 1. 查看当前版本并增量升级：d1batch23a -> d2batch23b -> d3batch23c
alembic current
alembic upgrade head

# 2. 粘连日期存量修复（先 dry-run 核对与 docs/updates-date-audit-22e.md 一致）
python -m scripts.fix_batch22e_glued_dates
python -m scripts.fix_batch22e_glued_dates --apply --backup backup_23a3_prod_$(date +%Y%m%d).json

# 3. 幂等导入 102 个基线结构化项目（保留人工维护数据不覆盖）
python -m scripts.seed_curated_programs
```

回滚命令（仅限未产生不可逆线上写入前或需恢复粘连日期修复前）：
```bash
python -m scripts.fix_batch22e_glued_dates --rollback backup_23a3_prod_YYYYMMDD.json

alembic downgrade d2batch23b     # 回滚 23C
alembic downgrade d1batch23a     # 回滚 23B
alembic downgrade c1channelmeta01  # 回滚 23A
```

## 五、三阶段平滑切换（未执行）

| 阶段 | `PROGRAMS_READ_MODE` | 学生端数据来源 | 验收门槛 |
|---|---|---|---|
| 阶段 1 | `static`（默认） | 仓库静态快照（剔除 `unpublishedIds`） | 零用户变化，`/api/health` 200 |
| 阶段 2 | `shadow` | 仍返回静态快照（后台并行只读校验 DB） | 调用 `GET /api/admin/programs/export-snapshot?mode=shadow` 确认 `onlyInStatic=[]`、`onlyInDb=[]`（或仅预期新增）、`fieldMismatches=[]`、`linkMismatches=[]`、0 草稿泄露 |
| 阶段 3 | `db` | PostgreSQL `published_version_id`（Redis `prog:pub:v1:g<gen>` 代际缓存） | 新增 #103 免重建立即可见、V2 草稿隔离、下架展示墓碑页且 `/saved` 保留、恢复生成不可变新版本 |

建议在阶段 3 同时配置 `PROGRAMS_MAX_SNAPSHOT_AGE_HOURS=24`（或严格模式 `PROGRAMS_STRICT_DB=1`），并在每次重大变更后通过 `/api/admin/programs/export-snapshot` 单向导出只读快照。

## 六、正式上线前仍需人工完成的外部核验项

1. **推送 `feat/batch23e-prod-ready` 创建 PR 并在 GitHub Actions 远端跑绿 `postgres:16` CI job**（本机已通过 PG 18.3）。
2. **在 Neon 控制台建立独立 Staging Branch**，使用真实 Vercel Serverless `@neondatabase/serverless` 驱动（非本地 HTTP shim）复测一次 `/api/admin/overview`、发布/下架/恢复与 `shadow` 报告。
3. **核实生产 Neon 当前 Alembic 版本与最近 7 天 `Public Feed Watch` 日志**。
4. **真机 iOS Safari / Android Chrome 复测**后台抽屉菜单、编辑弹窗滚动与键盘弹出可达性。
5. **配置线上 `ADMIN_TOKEN` / `ADMIN_OPERATORS_JSON`** 后再执行阶段 1 → 2 → 3 灰度切换。
