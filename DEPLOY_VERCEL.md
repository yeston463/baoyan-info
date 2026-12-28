# 保研信息网（`baoyan-info`）Vercel 公网部署手册（极简零库版 + 可选 Neon/Upstash 版）

> 产品已收敛为纯净的 **「985/211 院校与二级学院推免入口导航 + 本地关注院系巡检」**：不含假数据，不自动抓取截止日期，无需常驻爬虫。
> 仓内已包含压缩后的官方目录快照（`public/data/coverage-index.json` 64 KB、`directory-flat.json` 与 112 份按校明细 JSON），因此 **Vercel 免费版一键导入即可完整上线，连数据库都不是强制必填！**

---

## 方案 A：零数据库一键部署（推荐，最快 2 分钟上线）

1. 打开 [https://vercel.com](https://vercel.com) 并用 GitHub 登录。
2. 点击 **Add New → Project**，导入私有仓库 **`yeston463/baoyan-info`**。
3. 保持默认构建配置（[vercel.json](vercel.json) 已声明 `Next.js`）：
   - **Root Directory**：`.`（根目录）
   - **Install Command**：`npm ci`
   - **Build Command**：`npm run build`
   - **Node.js Version**：`22.x`
4. **不需要填任何环境变量**，直接点击 **Deploy**。
5. 上线后即可直接访问：
   - `/`：112 所 211（含 39 所 985）院校导航 + 全局跨校秒搜 2,843 个二级单元与 143 条推免专栏
   - `/saved`：关注院系清单、今日已巡检打钩、个人备注、一键导出 Markdown（保存在浏览器本地）
   - `/?tier=manualReview`：17 所受限/待补缺口高校及原始错误说明
   - `/api/health`：健康检查

> **说明**：零数据库模式下，`/api/coverage` 等 API 优雅回退至 `public/data/*.json` 静态快照，秒开、零冷启动、零数据库账单；以后若要在线多人共享/动态增删数据，再按下方方案 B 接入 Neon + Upstash 即可。

---

## 方案 B（可选扩展）：接入 Neon PostgreSQL + Upstash Redis REST

1. **Neon 免费版**：创建 Postgres 16 项目（建议新加坡/东京），在 Connect 复制：
   - **Pooled** 连接串（含 `-pooler.`）→ 填入 Vercel `DATABASE_URL`
   - **Direct** 连接串（不含 `-pooler.`）→ 仅本地跑 Alembic 迁移用
2. **Upstash Redis 免费版**：创建 Regional 免费库，复制 **REST API** 区块（不要用 `redis://` / `ioredis`）：
   - `UPSTASH_REDIS_REST_URL`
   - `UPSTASH_REDIS_REST_TOKEN`
3. **本地建表与导入 112/39 + 7 批台账**（本仓使用 **SQLAlchemy + Alembic**，非 Prisma/Drizzle）：
   ```powershell
   cd backend
   $env:DATABASE_URL = '<Neon Direct 连接串>'
   .venv\Scripts\alembic.exe upgrade head
   .venv\Scripts\python.exe -m app.seed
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
4. 在 Vercel **Settings → Environment Variables** 填入（参考 [.env.example](.env.example)）：
   - `DATABASE_URL`（Neon **Pooled**）
   - `UPSTASH_REDIS_REST_URL`
   - `UPSTASH_REDIS_REST_TOKEN`
   - `SESSION_SECRET`（`openssl rand -hex 32` 生成）
   - `APP_ENV=production`
   - `TZ=Asia/Shanghai`
   - `APP_BASE_URL=https://你的域名`
5. 重新 Deploy 即可。

---

## 绑定自定义域名

1. Vercel 项目 **Settings → Domains** 添加域名。
2. 按提示在 DNS 服务商添加 `CNAME`（子域名指向 `cname.vercel-dns.com`）或 `A` 记录（根域名指向 Vercel 提示 IP）。
3. 等待 SSL 生效后，若启用了方案 B，同步更新 `APP_BASE_URL`。

---

## 可选：本地定时更新官方入口/试跑脚本

- 自动抓通知已从产品主流程移除，**不需要**把任何爬虫部署到 Vercel，也不强制挂定时任务。
- 如未来你想定期核查 `public/data/*.json` 链接有效性，可在本地使用 `backend/app/discover_colleges.py`（严格 `verify=True`，不绕过 WAF/403/412）。

---

## 上线验证清单

- [ ] 打开 `/` 可搜索 `清华 计算机`、`复旦 医学院`、`地大`，直接出官方 `.edu.cn` 直链与 `☆ 关注` 按钮。
- [ ] 点击 `☆ 关注` 后顶栏 **`关注院系`** 角标 `+1`，打开 `/saved` 可打钩「今日已巡检」、写备注并复制 Markdown 清单。
- [ ] 打开 `/?tier=manualReview` 显示 **17** 所受限/待补缺口高校。
- [ ] 手机 `360px` 打开任意学校抽屉，长 `.edu.cn` URL 正常折行、无横向溢出。
- [ ] 访问 `/api/health` 返回 HTTP `200`。
- [ ] 页面内无任何虚构演示学校（`云岫`/`北原`/`清河`）与无根据的截止时间。
