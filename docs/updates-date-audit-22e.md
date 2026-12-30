# Batch 22E 存量 247 条官网公告日期审计与可回滚修复方案

- 审计日期：`2026-12-30`
- 审计来源：线上 `https://baoyan-info.vercel.app/api/updates` 全量拉取 **`247`** 条（`40` 条已含完整 `publishedDateKey`，`207` 条原为日期未知）。
- 检测规则：粘连 `DDYYYY.MM`、前导日期、分隔式 `DD YYYY.MM`、末尾 `MM-DD` / `YYYY-MM-DD`、括号日期、前导项目符号 `·•▪・`。

## 1. 检出异常汇总

| 异常类型 | 命中条数 | 处置方式 |
|---|---:|---|
| 粘连日期前缀 `DDYYYY.MM` | **`2`** | 解析器修复 + 前端兼容归一化 + 可回滚 SQL/脚本 |
| 标题前导项目符号 `·`（广西大学 `088`） | `6` | 展示层与新采集器统一清理，不破坏 `publishedAtRaw` |
| 其他末尾/括号/分隔式异常 | `0` | 无 |

## 2. 两条粘连日期修复预览（精确核验）

1. **`c9c41e0c9b6430927e488dc2eac37b12`**（`003 清华大学`）
   - 官方原文：`https://yz.tsinghua.edu.cn/info/1011/3264.htm`
   - 原 DOM 结构：`<div class="time"><em>18</em><span>2026.09</span></div><div class="name">2027年推荐免试直硕、直博生履行正式报名手续的通知及资格复审要求</div>`
   - 原标题：`182026.09 2027年推荐免试直硕、直博生履行正式报名手续的通知及资格复审要求`
   - 修复后标题：`2027年推荐免试直硕、直博生履行正式报名手续的通知及资格复审要求`（**保留 `2027年`**）
   - 修复前日期：`published_at_raw = NULL`, `published_date = NULL`
   - 修复后日期：`published_at_raw = '2026-09-18'`, `published_date = '2026-09-18'`

2. **`cf340060cf76130dc290c21cff0144f3`**（`003 清华大学`）
   - 官方原文：`https://yz.tsinghua.edu.cn/info/1011/3258.htm`
   - 原 DOM 结构：`<div class="time"><em>10</em><span>2026.09</span></div><div class="name">清华大学2027年推荐免试调剂信息</div>`
   - 原标题：`102026.09 清华大学2027年推荐免试调剂信息`
   - 修复后标题：`清华大学2027年推荐免试调剂信息`（**保留 `2027年`**）
   - 修复前日期：`published_at_raw = NULL`, `published_date = NULL`
   - 修复后日期：`published_at_raw = '2026-09-10'`, `published_date = '2026-09-10'`

## 3. 执行与回滚方案（不删除任何生产行）

### 方式 A：Python 脚本（默认 dry-run，推荐）
```bash
cd backend
python -m scripts.fix_batch22e_glued_dates
python -m scripts.fix_batch22e_glued_dates --apply --backup batch22e_backup.json
# 如需回滚
python -m scripts.fix_batch22e_glued_dates --rollback batch22e_backup.json
```

### 方式 B：精确 SQL 与回滚 SQL
```sql
BEGIN;
UPDATE source_feed_update
SET title = '2027年推荐免试直硕、直博生履行正式报名手续的通知及资格复审要求',
    published_at_raw = '2026-09-18',
    published_date = '2026-09-18'
WHERE id = 'c9c41e0c9b6430927e488dc2eac37b12'
  AND article_url = 'https://yz.tsinghua.edu.cn/info/1011/3264.htm';

UPDATE source_feed_update
SET title = '清华大学2027年推荐免试调剂信息',
    published_at_raw = '2026-09-10',
    published_date = '2026-09-10'
WHERE id = 'cf340060cf76130dc290c21cff0144f3'
  AND article_url = 'https://yz.tsinghua.edu.cn/info/1011/3258.htm';
COMMIT;
```

回滚 SQL：
```sql
BEGIN;
UPDATE source_feed_update
SET title = '182026.09 2027年推荐免试直硕、直博生履行正式报名手续的通知及资格复审要求',
    published_at_raw = NULL,
    published_date = NULL
WHERE id = 'c9c41e0c9b6430927e488dc2eac37b12';

UPDATE source_feed_update
SET title = '102026.09 清华大学2027年推荐免试调剂信息',
    published_at_raw = NULL,
    published_date = NULL
WHERE id = 'cf340060cf76130dc290c21cff0144f3';
COMMIT;
```

### 防覆盖保护
`backend/app/check_updates.py` 的 `upsert_feed_updates` 冲突策略仅更新 `last_checked_at`，并对 `published_date` 使用 `COALESCE(existing, excluded)`，**绝不覆盖** `title`、`first_seen_at` 或已有非空 `published_date`。即使在执行数据库回填前，前端 `lib/updates-date.ts` / `lib/updates-query.ts` 也已兼容还原展示与排序（并保留 `rawTitle` 原始字段供审计溯源）。
