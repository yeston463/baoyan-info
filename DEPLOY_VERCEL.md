# 保研信息网（`baoyan-info`）Vercel 公网部署手册

线上生产地址：**https://baoyan-info.vercel.app/**

> 产品为静态优先、零假数据的 **「全国 431 所推免高校与科研院所官方入口导航 + 本地关注院系巡检」**。仓内自带全部静态快照（`public/data/coverage-index.json`、`public/data/directory-compact.json`、`public/data/schools/001.json`–`431.json` 及 430 枚本地校徽），**无需数据库、无需环境变量、无需常驻爬虫即可一键部署到 Vercel 免费版。**

---

## 方案 A：零数据库静态优先部署（当前线上模式）

1. 打开 [vercel.com](https://vercel.com) 并导入私有仓库 **`yeston463/baoyan-info`**。
2. 构建配置保持默认（[vercel.json](vercel.json) 已声明 `Next.js`）：
   - **Root Directory**：`.`
   - **Install Command**：`npm ci`
   - **Build Command**：`npm run build`
   - **Node.js Version**：`22.x`
3. 无需填写任何环境变量（客户端仅在 `NEXT_PUBLIC_DATA_MODE=live` 时才请求 `/api/coverage` 等后端接口，避免空库返回 `500`）。
4. 主要路由：
   - `/`：431 所高校与院所导航、11,146 条院系/推免专栏跨校秒搜
   - `/schools/[id]`：431 个静态预渲染独立院校详情页（可直链分享）
   - `/saved`：本地关注院系、梯队分级、过期提醒、按校分组、JSON 导出/导入
   - `/?tier=schoolPortalOnly`：112 所「待补直链（仅校级入口）」清单
   - `/manifest.webmanifest`、`/robots.txt`、`/sitemap.xml`、`/opengraph-image`
   - `/calendar`、`/me` 重定向至 `/saved`；`/notices/[id]` 重定向至 `/`
   - `/api/health`：健康检查

---

## 方案 B（可选扩展）：接入 Neon PostgreSQL + Upstash Redis REST

未来若需多端同步或后台动态管理，可接入 Neon（Pooled 连接串填入 `DATABASE_URL`）与 Upstash REST（`UPSTASH_REDIS_REST_URL`、`UPSTASH_REDIS_REST_TOKEN`），并在 Vercel 设置 `NEXT_PUBLIC_DATA_MODE=live` 后重新部署。数据库迁移使用 **SQLAlchemy + Alembic**（参考 [.env.example](.env.example)）：

```powershell
cd backend
$env:DATABASE_URL = '<Neon Direct 连接串>'
.venv\Scripts\alembic.exe upgrade head
.venv\Scripts\python.exe -m app.seed
```

---

## 数据维护脚本与月度巡检

- **HTTPS 校验升级**：`backend/.venv/Scripts/python.exe -m app.upgrade_https`（严格 `verify=True`，校验跳转后仍为 `https://`）
- **重点高校官方直链补齐**：`backend/.venv/Scripts/python.exe -m app.enrich_top_institutions`（域名归属 + DNS + HEAD 校验）
- **重建压缩搜索索引与统计**：`backend/.venv/Scripts/python.exe -m app.build_compact_index`
- **月度死链审计**：GitHub Actions [`.github/workflows/link-audit.yml`](.github/workflows/link-audit.yml) 每月 1 号自动运行（也可手动 `workflow_dispatch`），生成 `link-audit-report.json` artifact。

---

## 上线后验证清单

- [ ] `/`、`coverage-index.json`、`directory-compact.json` 均返回 `200 OK`，无 `/api/coverage` 或 `/api/directory/search` 报错请求，无 `directory-flat.json` 请求。
- [ ] 搜索 `国科大 计算所`、`清华 计算机`、`西湖大学`、`地理所` 正常出直链与 `☆ 关注`；`116.webp` 与 `119.webp` 正常加载。
- [ ] `/schools/113`、`/schools/062` 可独立打开且支持一键复制分享链接。
- [ ] `/saved` 支持梯队标签、过期高亮、按校分组、导出/导入 JSON。
- [ ] `/calendar` 与 `/me` 重定向到 `/saved`；`/robots.txt`、`/sitemap.xml`、`/manifest.webmanifest` 与 `/opengraph-image` 均返回 `200 OK`。
- [ ] `360px` 手机视口下 **0px 水平溢出**，`仅看推免专栏` 与 `仅看院系直链` 与学科标签有清晰分隔。
