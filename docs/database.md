# 数据库设计

**v0.2 · 2026-12-27**。目标是让官方事实、本站归一化判断、学生个人记录和系统消息分层保存，避免一次采集直接覆盖历史。

## 1. 关系概览

```mermaid
erDiagram
  institution ||--o{ campus : has
  campus ||--o{ academic_unit : contains
  academic_unit ||--o{ official_source : publishes
  official_source ||--o{ source_check : runs
  official_source ||--o{ source_document : discovers
  source_document ||--o{ document_version : has
  document_version }o--o{ opportunity : supports
  opportunity ||--|{ opportunity_batch : contains
  opportunity_batch ||--o{ opportunity_event : schedules
  opportunity_batch }o--o{ academic_unit : applies_to
  opportunity_batch }o--o{ major : accepts
  user ||--o{ saved_item : saves
  user ||--o{ application : tracks
  opportunity_batch ||--o{ saved_item : is_saved
  opportunity_batch ||--o{ application : is_tracked
  application ||--o{ user_notification : receives
  opportunity_batch ||--o{ change_event : changes
  document_version ||--o{ change_event : evidences
```

## 2. 核心表

### 院校与来源

| 表 | 关键字段 | 约束与说明 |
| --- | --- | --- |
| `institution` | `id`, `canonical_name`, `aliases`, `moe_211`, `moe_985`, `status` | 名称是当前展示值；历史名称进别名表或别名 JSON；985 不单独复制一所学校 |
| `campus` | `id`, `institution_id`, `name`, `city`, `province`, `admission_unit_code` | 同一学校的独立招生单位／校区单列；`institution_id + name` 唯一 |
| `academic_unit` | `id`, `campus_id`, `parent_id`, `unit_type`, `name`, `code`, `coverage_status` | 支持研究生院、学院、系、研究所等树状关系；不能以通知数量推断存在性 |
| `official_source` | `id`, `academic_unit_id`, `url`, `source_kind`, `scope_note`, `check_policy`, `enabled`, `last_verified_at` | 官方栏目或公开附件入口；URL 归一化后唯一，允许同 URL 映射多个单元但要有范围依据 |
| `source_check` | `id`, `source_id`, `started_at`, `finished_at`, `status`, `http_status`, `content_hash`, `error_code`, `trace_id` | 每次检查不可更新覆盖；用于覆盖率和异常告警 |
| `coverage_assertion` | `id`, `academic_unit_id`, `admission_year`, `assertion_type`, `evidence_document_id`, `reviewer_id`, `reviewed_at` | 记录独立发布、统一发布、不适用、待核实等判断及证据 |

### 原文与归一化通知

| 表 | 关键字段 | 约束与说明 |
| --- | --- | --- |
| `source_document` | `id`, `source_id`, `canonical_url`, `discovered_at`, `latest_version_id`, `document_kind` | 一个官方页面或附件入口的稳定对象；URL 被替换时不覆盖历史 |
| `document_version` | `id`, `document_id`, `retrieved_at`, `published_at_raw`, `title_raw`, `body_hash`, `snapshot_key`, `mime_type`, `evidence_json` | 不可变版本；`evidence_json` 存字段到原文片段／页码／链接的定位 |
| `opportunity` | `id`, `stable_key`, `admission_year`, `announcement_year`, `title`, `stage`, `status`, `published_at`, `first_seen_at`, `last_verified_at`, `visibility` | 一项归一化机会，承载多个来源和版本；`stable_key` 不使用单个 URL |
| `opportunity_batch` | `id`, `opportunity_id`, `batch_label`, `application_status`, `start_at`, `end_at`, `date_precision`, `timezone`, `deadline_raw`, `uncertainty_reason`, `updated_from_version_id` | 可独立报名的批次；“招满即止”和精确截止可同时保留；时间字段不以空值伪造默认值 |
| `opportunity_event` | `id`, `batch_id`, `event_type`, `starts_at`, `ends_at`, `date_precision`, `raw_text`, `source_version_id` | 报名、材料、邮寄、考核、确认分别记录；日历只选报名截止事件 |
| `opportunity_unit` | `batch_id`, `academic_unit_id`, `scope_type`, `evidence_version_id` | 记录适用校级或院系范围，支持一个批次多个单位 |
| `opportunity_major` | `batch_id`, `major_id`, `scope_note`, `evidence_version_id` | 专业代码和学校原始方向并存；未说明与全校开放分开 |
| `document_opportunity` | `document_version_id`, `opportunity_id`, `relation_kind` | 原始通知、延期、补充、撤销、办法和相关公告分开关联 |
| `change_event` | `id`, `batch_id`, `event_kind`, `old_json`, `new_json`, `document_version_id`, `decision`, `decided_by`, `decided_at` | 版本化差异、自动决策或人工决策；撤回不删除原记录 |

### 用户与消息

| 表 | 关键字段 | 约束与说明 |
| --- | --- | --- |
| `user` | `id`, `email_ciphertext`, `email_lookup_hash`, `created_at`, `deleted_at`, `role` | 查找用不可逆哈希，展示与通知用加密邮箱；注销采用软删除并停发 |
| `login_code` | `id`, `email_lookup_hash`, `purpose`, `code_hash`, `expires_at`, `attempts`, `consumed_at`, `ip_hash` | 一次性消费、用途隔离、限流；不保存明文验证码 |
| `saved_item` | `user_id`, `batch_id`, `created_at` | `(user_id, batch_id)` 唯一；收藏和申请分表，不自动互相创建 |
| `application` | `id`, `user_id`, `batch_id`, `progress`, `result`, `note_ciphertext`, `remind_enabled`, `created_at`, `updated_at` | `(user_id, batch_id)` 唯一；备注加密；学生进度不被采集状态覆盖 |
| `notification_preference` | `user_id`, `email_enabled`, `days_before`, `timezone` | 站内默认开启，邮件默认关闭；仅支持北京时间首版也保留时区字段 |
| `user_notification` | `id`, `user_id`, `application_id`, `kind`, `payload_json`, `event_key`, `read_at`, `created_at` | `event_key` 幂等；payload 不含私人备注和敏感材料 |
| `delivery_attempt` | `id`, `notification_id`, `channel`, `scheduled_at`, `status`, `provider_id`, `error_code`, `attempt_count` | 站内和邮件分别记录；重试不能产生第二条业务消息 |

### 审计与任务

| 表 | 关键字段 | 约束与说明 |
| --- | --- | --- |
| `review_task` | `id`, `task_kind`, `document_version_id`, `reason_code`, `priority`, `status`, `assigned_to`, `resolved_at` | 队列事实来源；自动规则不能静默跳过需要复核的情况 |
| `audit_log` | `id`, `actor_type`, `actor_id`, `action`, `entity_type`, `entity_id`, `before_json`, `after_json`, `reason`, `created_at`, `request_id` | 追加写入；记录发布、合并、撤回、权限变化和关键读取 |
| `job_run` | `id`, `job_kind`, `dedupe_key`, `status`, `started_at`, `finished_at`, `attempt`, `error_code`, `trace_id` | 任务可重试、可补偿；`dedupe_key` 防重复执行 |

## 3. 状态约束

### 官方报名状态

`unknown` → `not_started` → `open` → `closed`，另外允许 `rolling`（招满即止）、`paused_review`（时间或来源待核实）、`filled`（官方明确已满）、`cancelled`。状态由批次时间、原文证据和人工确认计算，不能由学生进度写入。

### 学生进度

`preparing` → `submitted` → `awaiting_assessment` → `assessed` → `finished`，允许本人回退或 `withdrawn`。结果单独使用 `unknown`、`admitted`、`excellent`、`passed`、`waitlisted`、`rejected`、`other`，禁止把 `excellent` 自动转为 `admitted`。

### 发布状态

`candidate` → `reviewing` 或 `published`；还允许 `rejected`、`withdrawn`、`superseded`。已发布版本不能被采集器直接删除或覆盖，只能产生新的版本和 change event。

## 4. 索引与一致性

- `opportunity`：标题、校名、别名、院系和专业归一化字段建立 `pg_trgm`；阶段、年度、可见性和最后核对时间建立组合索引。
- `opportunity_batch`：`(application_status, end_at)`, `(admission_year, stage)`, `(opportunity_id, batch_label)`；未定日期不写假日期，另有 `date_precision` 和 `uncertainty_reason` 索引。
- `official_source`：URL hash、启用状态和下次检查时间；`source_check(source_id, started_at desc)`。
- 用户表：邮箱哈希唯一；个人相关查询必须先限定 `user_id`，不建立跨用户备注搜索索引。
- 关键事务：发布版本、批次变更、change event 和审核任务在同一事务中提交；通知排期由 outbox／任务表异步生成并以版本号校验。

## 5. 迁移和种子数据

1. 第一条迁移创建枚举、表、索引、行级访问所需约束和审计触发器；每次迁移单独文件，CI 在空库和上一版本库各执行一次。
2. 种子只放教育部 112／39 学校基线和状态为待核实的占位院校单元，不伪造院系来源、通知或截止时间。
3. 院校及专业真实数据通过可审计导入文件进入，保存来源 URL、抓取时间、校验和和导入人。重跑种子必须幂等，不能删除学生数据或历史版本。

## 6. 保留与删除

- 学生主动注销：立即停止邮件，删除或匿名化个人收藏、申请、备注和消息；保留不可逆的最小审计记录以保证系统可追溯。
- 官方文档版本、字段证据和变更记录不能因为当前公告下线而删除；对象存储快照按可配置保留期清理，但数据库要保留不可变哈希和出处。
- 运行日志与抓取失败详情有短期保留期；`audit_log`、覆盖验收证据和通知版本使用更长的业务保留期，具体天数作为部署配置而非代码常量。
