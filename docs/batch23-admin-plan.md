# Batch 23 数据运营后台审计与实施方案

- 审计日期：`2026-12-30`
- 审计范围：`/admin`（[AdminWorkspace.tsx](file:///c:/Users/赵航/Desktop/priten/baoyan-info/components/AdminWorkspace.tsx)）、`app/api/admin/*`（7 个 Route Handlers）、[admin-auth.ts](file:///c:/Users/赵航/Desktop/priten/baoyan-info/lib/admin-auth.ts)、Neon ORM 模型（[models.py](file:///c:/Users/赵航/Desktop/priten/baoyan-info/backend/app/models.py)）、5 份 Alembic 迁移及 `public/data/*.json` 静态资产链路。
- 原则：**暂不执行破坏性数据库迁移**，保留现有免注册本地优先架构、`431` 院校与 `102` 精选结构化项目，所有表结构变更均采用向后兼容的增量迁移。

---

## 一、现状审计

### 1. 已有能力（可复用）
- **服务端鉴权（[admin-auth.ts](file:///c:/Users/赵航/Desktop/priten/baoyan-info/lib/admin-auth.ts)）**：恒定时间 `ADMIN_TOKEN` 校验（SHA-256 + `timingSafeEqual`）、HttpOnly HMAC 签名 Cookie（8 小时有效）、`fail-closed` 未配置默认 403；支持 `x-admin-token` 与 `Bearer`。
- **现有 4 个管理 Tab**：数据概览（覆盖率/缺失渠道导出）、纠错审核（原子 CTE 防并发重复写入 + `audit_log` 写入 + Redis 缓存失效）、官方渠道维护、官网监测快照。
- **已有 Neon 核心表（已建或已在模型中）**：`institution`、`campus`、`academic_unit`、`official_source`、`source_check`、`source_document`、`document_version`、`opportunity`、`opportunity_batch`、`opportunity_event`、`change_event`、`review_task`、`audit_log`、`job_run`、`link_feedback`、`follow_sync_space`、`official_channel_meta`、`source_feed_update`。

### 2. 关键缺口与风险

| 维度 | 当前状态 | 风险 / 痛点 |
|---|---|---|
| **官网公告管理** | `source_feed_update` 仅在 `/api/admin/overview` 展示最近 20 条，无分页、无检索、无人工校正入口 | 遇到清华 `182026.09` 粘连日期或误采公告时，无法在后台直接编辑或隐藏 |
| **公告 → 项目草稿** | `curated-programs.json` 与 `source_feed_update` 完全割裂，全靠手改 JSON + `git push` | 运营效率低，易漏字段或写错 `collegeUnitId` / `announcementUrl` |
| **项目库生命周期** | **102 个项目全在静态文件 `public/data/curated-programs.json`**，数据库无对应发布/草稿/版本表 | 无法在后台在线新增/编辑/预览/发布/下架，也无回滚历史版本 |
| **数据质量异常检测** | 靠离线 Python 一次性脚本巡检（如 Batch 22A/22E） | 无法在后台实时发现粘连日期、重复 URL、HTTP 404/扫描 PDF、过期 `verifiedAt`、缺失 `portalUrl` |
| **权限与审计粒度** | 单一共享 `ADMIN_TOKEN`，`actor_id` 固定为 `'admin_token'` | 无法区分多操作者，也缺少“写前快照一键回滚”与操作类型筛选 |
| **静态 JSON ↔ DB 一致性** | `coverage-index.json` / `official-channels.json` / `curated-programs.json` 为构建时静态产物；`official_channel_meta` / `source_feed_update` 为运行时 Neon 表 | 易出现两套来源数量漂移（如 Batch 21C 新增渠道后需手动触发 `feed-watch` workflow 才同步到 Neon） |

---

## 二、Batch 23 目标架构与增量数据表（零破坏）

保留 `institution` / `official_source` / `official_channel_meta` / `source_feed_update` / `link_feedback` / `audit_log` 原样不动，仅新增 **3 张向后兼容增量表** + 为 `source_feed_update` 增量补列：

### 1. `source_feed_update` 增量列（可空、无破坏）
- `raw_title TEXT NULL`：首次采集原始标题（永不被清洗覆盖）
- `is_hidden BOOLEAN NOT NULL DEFAULT FALSE`：软隐藏误采公告（绝不物理删除历史行）
- `manual_verified_at TIMESTAMPTZ NULL`：人工核验时间戳
- `manual_verified_by VARCHAR(64) NULL`：核验操作者标识
- `linked_program_id VARCHAR(100) NULL`：已转换或关联的结构化项目 ID
- 保障策略：采集器 `upsert_feed_updates` 遇 `manual_verified_at IS NOT NULL` 时仅更新 `last_checked_at`，**零覆盖**人工校正结果。

### 2. 新增 `curated_program`（招生项目主表，镜像静态 JSON 语义）
- `id VARCHAR(100) PRIMARY KEY`（保持 `prog-064-2027-tm` 等稳定 ID）
- `institution_id VARCHAR(16) NOT NULL REFERENCES institution(id)`
- `college_unit_id VARCHAR(80) NULL`
- `status VARCHAR(24) NOT NULL DEFAULT 'draft'`（`draft` / `published` / `unpublished` / `archived`）
- `current_version INT NOT NULL DEFAULT 1`
- `payload_json JSONB NOT NULL`（完整存储现有 `CuratedProgram` 结构，含 `materialItems`、`batches`、`relatedLinks`、`contentVerification`）
- `verified_at VARCHAR(10) NULL`、`updated_by VARCHAR(64) NULL`、`published_at TIMESTAMPTZ NULL`、`updated_at TIMESTAMPTZ NOT NULL`
- 索引：`(status, institution_id)`、`(updated_at DESC)`

### 3. 新增 `curated_program_version`（不可变历史版本与一键恢复）
- `id VARCHAR(64) PRIMARY KEY`
- `program_id VARCHAR(100) NOT NULL REFERENCES curated_program(id) ON DELETE CASCADE`
- `version INT NOT NULL`（`UNIQUE(program_id, version)`）
- `action VARCHAR(32) NOT NULL`（`import_seed` / `create_draft` / `edit` / `publish` / `unpublish` / `restore`）
- `payload_json JSONB NOT NULL`
- `diff_summary_json JSONB NULL`（字段级变更前后对比）
- `actor_id VARCHAR(64) NOT NULL`、`reason TEXT NULL`、`created_at TIMESTAMPTZ NOT NULL`

### 4. 新增 `data_quality_issue`（异常巡检池，可选，亦可初期按规则实时计算）
- `id`、`entity_type`（`feed_update` / `program` / `channel`）、`entity_id`、`rule_code`（如 `GLUED_DATE` / `MISSING_PUB_DATE` / `DEAD_LINK` / `SCAN_PDF` / `STALE_VERIFICATION` / `DUPLICATE_URL`）、`severity`（`p0` / `p1` / `p2`）、`status`（`open` / `resolved` / `ignored`）、`detail_json`、`detected_at`、`resolved_at`。

---

## 三、分阶段实施路径（Batch 23A → 23D）

### Batch 23A — 官网公告管理与人工纠错（P0）
1. 增量 Alembic 迁移（`d1batch23a_admin_ops_cols.py`）：仅给 `source_feed_update` 增加可空列，附 `downgrade()` 与降级兼容读取。
2. 新增接口：
   - `GET /api/admin/updates`（分页、学校/关键字/异常规则筛选、含已隐藏）
   - `PATCH /api/admin/updates/[id]`（修正 `title` / `publishedDate` / `isHidden` / `manualVerified`，保留 `raw_title` 并写入 `audit_log` + 失效 Redis `upd:v*`）
   - 批量修复入口（先 `dryRun: true` 预览变更前后，再确认提交）
3. `/admin` 新增 **「公告管理」** Tab，可直接勾选修复清华同类粘连日期或软隐藏无关公告（如历史武大干部选拔行，不物理删除）。

### Batch 23B — 公告一键转项目草稿 & 项目库在线 CRUD/版本（P0）
1. 增量迁移建 `curated_program` 与 `curated_program_version`，提供**幂等种子脚本** `backend/scripts/seed_curated_programs.py` 从 `public/data/curated-programs.json` 导入 102 项为 `status='published'`（`version=1`）。
2. 新增接口：
   - `POST /api/admin/programs/from-update`（读取某条 `source_feed_update`，预填学校、学院归属、公告原文 URL/标题/发布日期，生成 **`draft`**，未知字段严格保持 `未明确`，**绝不自动猜测截止时间**）
   - `GET / POST /api/admin/programs`、`GET / PATCH /api/admin/programs/[id]`
   - `POST /api/admin/programs/[id]/publish`、`.../unpublish`、`.../restore`（乐观锁 `expectedVersion`，防多人覆盖，每次操作追加 `curated_program_version` 与 `audit_log`）
3. `/admin` 新增 **「项目运营」** Tab：列表筛选（草稿/已发布/已下架/待核验）+ 结构化表单 + **实时学生视角预览弹窗**（复用 `ProgramDetailClient` 只读模式）+ 版本对比与一键恢复。

### Batch 23C — 数据质量异常检测 & 操作审计/多管理员权限（P1）
1. 新增 `GET /api/admin/quality-report` 实时检测：
   - 粘连日期 / 缺发布日期 / 标题异常符号
   - `curated_program`：`pending_link`、`link_readable`（扫描 PDF / 验证码）、超过 90 天未复核、`applyEndDate` 等于 `publishedAt` 疑似误填、同校同 `announcementUrl` 重复
   - `official_channel_meta`：缺少 `sourceUrl`、连续探测失败、985/211 缺失报名系统或公众号清单
2. 权限平滑升级（不强制中断现有单管理员）：
   - 阶段 1：支持环境变量 `ADMIN_OPERATORS_JSON`（可选，`[{ id, name, role: "admin"|"editor"|"viewer", tokenSha256 }]`），兼容现有 `ADMIN_TOKEN` 作为超级管理员；`viewer` 只读、`editor` 可改草稿/修公告、`admin` 可发布/下架/回滚/审纠错。
   - 阶段 2：`audit_log` 支持按 `entity_type`、`actor_id`、时间范围筛选，并展示字段级 JSON diff。

### Batch 23D — 静态 JSON ↔ 数据库一致性与双轨发布（P1）
1. **单向权威原则**：
   - 在 DB 迁移完成后，`curated_program`（`status='published'`）为运营权威源；
   - 提供 **「导出并校对静态快照」** 接口（`GET /api/admin/programs/export-snapshot`）和 GitHub Actions 定时任务（校验 Neon 与仓库 `public/data/curated-programs.json`、`official-channels.json` 的哈希与条数差异，发现漂移自动开 Issue/告警，绝不静默丢数据）。
2. **线上读取策略（零停机平滑切换）**：
   - `/programs` 与 `/programs/[id]` 默认 ISR/短缓存优先读 Neon `status='published'`，DB 不可用时**自动回退**至 `public/data/curated-programs.json`（保留静态站可用性与 SEO）。
   - 上线前校验门槛：`publishedCount >= 102`、`0` 重复 ID、`0` 非 `.edu/.ac/.cas.cn` `officialUrl`。

---

## 四、暂不执行与验收标准

- **本次不执行**：任何 `DROP`/`ALTER COLUMN ... TYPE` 破坏性迁移、直接删除生产历史行、全网自动 OCR 或大模型猜测截止日期。
- **每阶段验收门禁**：Alembic `upgrade` / `downgrade` 双向通过（SQLite/Postgres 测试库）、未授权请求返回 `401`/`403`、`viewer` 写入返回 `403`、并发编辑冲突返回 `409`、版本恢复产生新版本（不抹除历史）、前台 `typecheck`/`lint`/`test`/`build` 与 Playwright `360`–`1366px` 无重叠/无报错。
