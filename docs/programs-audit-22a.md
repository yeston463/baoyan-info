# Batch 22A 招生项目官方来源准确性审计清单

- 审计日期：`2026-12-30`
- 审计范围：原全部 `15` 个 `contentVerification: "link_readable"` 项目（含 `prog-064-2027-tm` 及剩余 `14` 个院系项目）
- 核验方法：Playwright 真实 Chromium 渲染（针对 SPA / `pdf.js` iframe）+ `PyMuPDF` 提取内嵌官方 PDF 全文逐项核对（学校、学院、入学年份、接收推免 vs 博士/外推/栏目首页、截止日期与精确时刻、材料与考核规则）
- 审计后全库统计（共 `102` 项，`15` 校级 + `87` 学院/研究所级）：
  - **`verified_content`：`99`**（原 `87` → **`+12`**）
  - **`link_readable`：`3`**（原 `15` → **`-12`**，均为扫描图片 PDF 或验证码保护附件，绝不猜测或绕过）
  - **`pending_link`：`0`**

## 逐项审计结果（15 项）

| # | 项目 ID | 学校 / 学院 | 原状态 | 核验结论 | 官方正文 / PDF 依据 | 关键校正 | 新状态 |
|---|---|---|---|---|---|---|---|
| 1 | `prog-064-2027-tm` | 中国科学技术大学 · 校级 | `link_readable` | **错误来源已修复**（原 `column/184` 实为博士招生简章栏目） | `https://yz.ustc.edu.cn/article/2850`（Playwright 渲染全文，`2026-09-03` 发布，`2026-08-28` 落款） | 替换 URL/标题/发布日，更新 6 项校级材料、`http://yz.chsi.com.cn/tm` 与咨询/申诉电话 | `verified_content` |
| 2 | `prog-003-2027-cs` | 清华大学 · 计算机科学与技术系 | `link_readable` | 匹配 2027 硕士推免考核及录取办法 | `https://www.cs.tsinghua.edu.cn/__local/A/E5/1E/25B0BC7FF958106B573533962A8_2C6CFFD3_1B7E1.pdf`（3 页 / 1,088 字） | 补齐现场上机 20% + 综合 5% + 专业面试 75%、入围比例 150%-200%、不适用工程硕博 | `verified_content` |
| 3 | `prog-003-2027-ee` | 清华大学 · 电子工程系 | `link_readable` | 匹配 2027 硕士推免考核及录取办法 | `https://www.ee.tsinghua.edu.cn/__local/2/1C/53/E8313A87800A24F0321AE2FB16D_A7087438_1C42E.pdf`（3 页 / 1,117 字） | 补齐 09-02~03 资格审查、09-03~04 5 小组现场面试（≥20min）、入围 150%-400% | `verified_content` |
| 4 | `prog-041-2027-math` | 复旦大学 · 数学科学学院 | `link_readable` | 匹配 2027 部分专业接收推免通知 | `https://math.fudan.edu.cn/_upload/article/files/8b/cc/b4789252464181fe4805e0570421/8ab61411-f595-4d15-8416-a9983a8b0685.pdf`（1 页 / 579 字） | 补齐金融专硕 6 人、排名前 30%、截止 **`2026-09-27 12:00`**、问卷星传个人陈述（无纸质） | `verified_content` |
| 5 | `prog-051-2027-cs` | 南京大学 · 计算机学院 | `link_readable` | 匹配 2027 接收推免实施细则 | `https://cs.nju.edu.cn/_upload/article/files/f2/b9/d86762b24f738b23514b03b701bd/d04cf9c6-5a9b-40c4-9281-1bc5542b9d34.pdf`（4 页 / 3,038 字） | 补齐南大系统 `08-03` 至 `08-12`、复试 `09-04~06`、跨专业 60% 课程加试、材料寄送 `09-20` | `verified_content` |
| 6 | `prog-062-2027-math` | 浙江大学 · 数学科学学院 | `link_readable` | 匹配 2027 招收推免生综合考核细则 | `http://www.math.zju.edu.cn/_upload/article/files/7c/31/79663b964a7ca131f73b3c4ce48b/655ead28-853e-42c1-9442-8dbc392dc440.pdf`（6 页 / 2,925 字） | **移除误填的 `applyEndDate: 2026-09-10`**（细则发布日）；补齐直博 CET-6≥460 等硬指标及 7 项材料 | `verified_content` |
| 7 | `prog-056-2027-see` | 中国矿业大学 · 电气工程学院 | `link_readable` | 匹配 2027 接收推免（直博）补充公告 | `https://see.cumt.edu.cn/__local/E/88/65/9DA7E48CF0A76B897E034BC35B7_9387F82A_21382.pdf`（3 页 / 1,230 字） | 明确仅招收直博生（080800 / 085801）、须提前联系导师、补齐 9 项材料 | `verified_content` |
| 8 | `prog-087-2027-ose` | 华南师范大学 · 光电科学与工程学院 | `link_readable` | 匹配 2027 接收推免（含直博）公告 | `https://statics.scnu.edu.cn/pics/ose/2026/0916/1789555061410656.pdf`（5 页 / 2,073 字） | 补齐 5 个专业与计划数、网络远程复试、预报名系统 `yanzhao.scnu.edu.cn` 与 5 项材料 | `verified_content` |
| 9 | `prog-041-2027-ciram` | 复旦大学 · 智能机器人与先进制造创新学院 | `link_readable` | 匹配 2027 工程硕博第二轮接收推免通知 | `https://ciram.fudan.edu.cn/_upload/article/files/a7/33/de51e29140a58f2a0c5237630c09/5c479d49-ca38-4e38-8f3c-1ba2fdaa8b16.pdf`（2 页 / 558 字） | 补齐 085400 直博 2 人、`2026-09-21 18:00` 至 `09-23 09:00`、排名前 30%、一页 PDF 简历邮件报名 | `verified_content` |
| 10 | `prog-042-2027-math` | 同济大学 · 数学科学学院 | `link_readable` | 匹配 2027 接收推免（含直博）复试通知 | `https://math.tongji.edu.cn/__local/2/F4/5D/6DD85C8B76455F3F9D08BB7CEA3_94A36831_30243.pdf`（3 页 / 1,618 字） | 补齐预报名基准 `09-08 12:00`、线下笔面试 `09-15~17`（350 分制）与核验原件清单 | `verified_content` |
| 11 | `prog-042-2027-celiang` | 同济大学 · 测绘与地理信息学院 | `link_readable` | 匹配 2027 预推免（直博第一批）补充通知 | `https://celiang.tongji.edu.cn/__local/F/33/8A/34934442406B95ECA68A818B757_681112F0_A06F.pdf`（1 页 / 170 字） | 补齐精确截止调整 **`2026-08-20 12:00`** | `verified_content` |
| 12 | `prog-051-2027-is` | 南京大学 · 智能科学与技术学院 | `link_readable` | 匹配 2027 接收推免实施细则 | `https://is.nju.edu.cn/_upload/article/files/2d/0d/29bac5664b849947ce6707f22f78/12ad8be8-7e77-4aa1-98bb-4420814e74d4.pdf`（4 页 / 2,521 字） | 补齐南大系统 `08-03` 至 `08-14`、苏州校区、跨专业加试 120min、4 项材料 | `verified_content` |
| 13 | `prog-051-2027-se` | 南京大学 · 软件学院 | `link_readable` | 标题/HTTP 200 匹配，PDF 为纯扫描图片 | `https://software.nju.edu.cn/DFS//file/2026/08/03/20260803195621945n2slit.pdf`（3 页 / 681 KB / 0 文本层） | 清除未核验的具体材料项，避免伪造文本；待人工目视录入 | `link_readable` |
| 14 | `prog-051-2027-ise` | 南京大学 · 智能软件与工程学院 | `link_readable` | 标题/HTTP 200 匹配，PDF 为纯扫描图片 | `https://ise.nju.edu.cn/__local/8/FC/F2/29EBAC8FD794ABCA7C80A597609_D7AED2C4_9572A.pdf`（3 页 / 612 KB / 0 文本层） | 保持诚实留空，待人工目视录入 | `link_readable` |
| 15 | `prog-091-2027-dqxy` | 西南交通大学 · 电气工程学院 | `link_readable` | 标题/HTTP 200 匹配，附件受验证码保护 | `download.jsp` 返回「请输入验证码下载附件」 | 按合规原则不绕过验证码，保持待核验说明 | `link_readable` |

## 排除项检查

- 除 `prog-064-2027-tm` 原 `column/184`（博士招生简章栏目）已替换为真实接收推免正文外，其余 `14` 项全部为 `2027` 入学季真实接收推免/预推免/直博通知，无本校外推方案、无博士简章、无栏目首页混入。
