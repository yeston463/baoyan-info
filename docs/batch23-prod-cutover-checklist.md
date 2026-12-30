# Batch 23D 生产环境迁移与平滑切换清单（未执行）

> **重要声明**：以下全部生产操作在本次开发中**均未执行**。本轮所有迁移、回填、回滚、项目发布、下架、版本恢复及角色写入验证均在本地隔离 SQLite 环境与测试桩中完成。

## 一、权限与环境变量准备（未执行）

| 变量名 | 用途 | 备注 |
|---|---|---|
| `ADMIN_TOKEN` | 超级管理员口令 | 仅 Vercel 服务端环境变量，**严禁 `NEXT_PUBLIC_`** |
| `ADMIN_OPERATORS_JSON` | 可选：具名 `viewer`/`editor`/`admin` 列表 | 仅保存 `tokenSha256`（64 位小写 hex），不保存明文口令 |
| `ADMIN_SESSION_SECRET` | 可选：独立 Cookie HMAC 签名密钥 | 未设时回退使用 `ADMIN_TOKEN` |
| `PROGRAMS_READ_MODE` | 招生项目公开读取开关 | `static`（默认，零变化）/ `shadow`（影子对比）/ `db`（数据库权威） |

## 二、备份与回滚前提（未执行）

1. 在 Neon 控制台对生产分支创建时间点快照 / Branch 备份（例如 `backup-before-batch23`）。
2. 在独立目录导出只读 `source_feed_update` 与 `audit_log` 备份，确认备份文件可读且校验哈希。
3. 确认回滚条件：
   - 任意迁移失败；
   - `shadow` 模式对比出现意外 ID 缺失、字段差异或草稿泄露；
   - 公开页面 5xx 升高或 `/programs/[id]` 出现未预期 404；
   - **紧急回滚开关**：将 `PROGRAMS_READ_MODE` 切回 `static`（同时确保 `unpublishedIds` 撤回列表同步，避免复活已下架项目）并触发 Vercel redeploy。

## 三、迁移与种子执行顺序（未执行，需人工授权）

```bash
# 1. 先在 Neon 分支或隔离库演练，再针对生产连接串执行
cd backend
export DATABASE_URL="postgresql://..."  # 使用 Neon 非 pooled 直连或已验证迁移连接

# 查看当前版本
alembic current

# 按顺序增量升级：d1batch23a -> d2batch23b -> d3batch23c
alembic upgrade head

# 2. 粘连日期存量修复（先 dry-run 核对与 docs/updates-date-audit-22e.md 一致）
python -m scripts.fix_batch22e_glued_dates
# 人工确认预览后执行（备份文件不可重名覆盖）
python -m scripts.fix_batch22e_glued_dates --apply --backup backup_23a3_prod_$(date +%Y%m%d).json

# 3. 幂等导入 102 个基线结构化项目（保留人工维护数据不覆盖）
python -m scripts.seed_curated_programs
```

如遇异常需回滚：
```bash
# 存量修复回滚（自动跳过修复后被人工编辑的记录）
python -m scripts.fix_batch22e_glued_dates --rollback backup_23a3_prod_YYYYMMDD.json

# Alembic 降级回滚（仅限尚未产生不可逆线上写入前）
alembic downgrade d2batch23b   # 回滚 23C
alembic downgrade d1batch23a   # 回滚 23B
alembic downgrade c1channelmeta01  # 回滚 23A
```

## 四、双轨影子对比与切换步骤（未执行）

1. **阶段 1（默认 `PROGRAMS_READ_MODE=static`）**：代码上线但线上读取路径 100% 保持静态 JSON，零用户可见风险。
2. **阶段 2（`PROGRAMS_READ_MODE=shadow`）**：
   - 调用 `GET /api/admin/programs/export-snapshot?mode=shadow` 逐 ID、逐字段核对 DB 已发布版本与仓库 `public/data/curated-programs.json`；
   - 核验门槛：`publishedCount >= 102`、`0` 重复 ID、`0` 草稿泄露、`0` 缺失 `officialUrl`、SHA-256 摘要一致。
3. **阶段 3（`PROGRAMS_READ_MODE=db`）**：
   - DB 已发布版本成为唯一运营权威来源；
   - `public/data/curated-programs.json` 改为单向生成的只读快照（包含 `snapshotVersion`、`generatedAt`、`batchId`、`count`、`sha256`、`unpublishedIds`）；
   - 发布/下架/恢复自动触发 `bumpCacheGeneration("programs")` + `revalidatePath("/programs")` + `revalidatePath("/programs/[id]")` + `revalidatePath("/sitemap.xml")`；
   - PWA `public/sw.js` 已将 `/data/curated-programs.json` 调整为 `network-first`（缓存版本升级至 `baoyan-info-v3`），确保在线用户不会读到撤回前缓存。

## 五、观测指标与上线后验证

- `/api/health` 返回 200，DB / Redis 状态正常。
- `/api/updates` 隐藏清华/武大测试行后：列表、搜索、`totalInDb`、`counts`、首页、院校时间轴与未读角标全部同步减少。
- `/admin` 未授权返回 401/403；`viewer` 写入返回 403；`editor` 可建草稿/提议但不可发布；`admin` 发布/下架/恢复产生不可变新版本与 `audit_log`。
- `/programs/[id]` 打开已下架项目 ID 显示明确的「该项目已下架 / 暂停公开」提示，且用户 `/saved` 已有个人申请记录完整可读。
