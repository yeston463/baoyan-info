# 保研信息网（`baoyan-info`）

线上地址：**https://baoyan-info.vercel.app/**

零假数据、静态优先的全国推免资格高校与科研院所官方入口导航。**不自动抓取通知截止日期**，所有公告、时间与要求以各校官网为准；支持本地收藏关注院系、梯队分级、过期提醒与每日巡检备份。

## 当前收录概览（2026-12-29）

| 指标 | 数值 | 说明 |
| --- | --- | --- |
| 高校与科研院所 | **431** | 严格保留教育部基线 `112` 所 211（含 `39` 所 985、`73` 所仅 211），另含 `319` 所非 211 推免高校/院所（含国科大及中科院院属研究所、2025 新增备案 `67` 所、全部双一流高校） |
| 候选二级学术单元 / 研究所 | **10,124** | 含学院、系、研究院/所、医学院/部、附属医院（已清理 640 条新闻噪声行）；其中 `319` 所为官网直采，`112` 所标注为「仅校级入口 / 公开搜索补录」 |
| 推免 / 夏令营官方入口 | **382** | 覆盖 `176` 所高校与院所（已补齐全部 11 所此前缺项的 985 高校官方入口） |
| 本地静态校徽 | **430 / 431** | 覆盖率 99.8%，零外链防盗链；仅 `172` 河北中医药大学因官网超时暂用首字占位徽标 |
| 链接协议 | **8,792 HTTPS** | 经严格 `verify=True` 与跳转协议校验，其余 `1,676` 条保留 `http://` 原状 |
| 压缩搜索索引 | **1.20 MB raw** | `public/data/directory-compact.json`（较 `directory-flat.json` 缩小 68.3%） |
| 实时数据库 | **Neon + Upstash** | 已全量导入 Neon PostgreSQL 并启用 `NEXT_PUBLIC_DATA_MODE=live`（兼容 `KV_REST_API_*` 缓存） |

## 核心功能

- **首页导航（`/`）**：跨校秒搜 11,146 条学院与推免专栏（支持中文输入法组合态保护、中科院简称别名如 `地理所`/`计算所`）、快捷搜索标签、学科直达标签、`仅看推免专栏` / `仅看院系直链` 质量开关、多校区与仅校级入口诚实标注。
- **独立院校详情页（`/schools/[id]`）**：全部 431 所静态预渲染（如 `/schools/113` 国科大与中科院院所），支持按单位类型筛选、关键词搜索及一键复制分享链接。
- **关注与巡检工作台（`/saved`）**：数据仅保存在浏览器 `localStorage`（无需登录），支持 `冲刺 / 稳妥 / 保底` 梯队标签与筛选、超过 3 天 / 未巡检高亮提醒、按学校分组、复制待巡检链接、Markdown 导出及校验式 JSON 导出/导入备份。
- **PWA 与 SEO**：提供 `app/manifest.ts`、轻量离线缓存 `public/sw.js`、`app/robots.ts`、`app/sitemap.ts`（含 431 条院校 URL）与 `app/opengraph-image.tsx` 分享卡片。
- **月度死链巡检**：[`.github/workflows/link-audit.yml`](.github/workflows/link-audit.yml) 每月 1 号对 431 个校级入口执行礼貌 `HEAD` 审计并上传 `link-audit-report.json`。

## 常用本地命令

```powershell
# 前端校验与构建
npm ci
npm run typecheck
npm run lint
npm test
npm run build

# 后端脚本检查与数据工具
cd backend
.venv\Scripts\ruff.exe check app tests
.venv\Scripts\python.exe -m app.enrich_top_institutions
.venv\Scripts\python.exe -m app.upgrade_https
.venv\Scripts\python.exe -m app.build_compact_index
```

部署步骤见 [DEPLOY_VERCEL.md](DEPLOY_VERCEL.md)；早期设计评审稿留存于 `docs/`；校徽来源与版权说明见 [public/logos/ATTRIBUTION.md](public/logos/ATTRIBUTION.md)。
