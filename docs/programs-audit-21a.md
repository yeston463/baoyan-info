# Batch 21A · 33 个结构化招生项目数据质量审计清单

- 审计日期：`2026-12-30`
- 项目总数：`33`（HTTP 200 可达 **`32 / 32`**，无原文直链 **`1`** 项：哈工大校本部 `037`）
- 核验状态变化：`verified_content` **`23 → 25`**（新增核实 **武大计算机学院**、**西交软件学院** 2 项），`link_readable` **`9 → 7`**，`pending_link` **`1`**

## 一、10 个重点非 `verified_content` 项目核验结论

| 项目 ID | 院校与院系 | HTTP | 原状态 → 新状态 | 审计结论 |
|---|---|---|---|---|
| `prog-073-2027-cs` | 武汉大学 · 计算机学院 | `200` | `link_readable` → `verified_content` | 正文可读，已核对 6 个招生专业、约 101 名硕士/50 名直博计划及 9 月 21-24 日国家系统节点，升级为 `verified_content` |
| `prog-101-2027-se` | 西安交通大学 · 电信学部—软件学院 | `200` | `link_readable` → `verified_content` | 正文可读，已核对校内窗口 `2026-09-04 ~ 09-14`、5 项原文材料清单及跨学科条件，升级为 `verified_content` |
| `prog-064-2027-tm` | 中国科学技术大学 · 各院系（例：纳米科学技术学院等） | `200` | `link_readable` → `link_readable` | 发现 `column/184` 实际展示博士招生简章栏目（SPA 路由），已如实标注，保持 `link_readable` |
| `prog-037-2027-tm` | 哈尔滨工业大学 · 校本部（各学部学院分批审核） | `—` | `pending_link` → `pending_link` | 已在 `yzb.hit.edu.cn` 首页确认推免系统入口并更新 `portalUrl`，2027 总通知直链仍待补，保持 `pending_link` |
| `prog-003-2027-cs` | 清华大学 · 计算机科学与技术系 | `200` | `link_readable` → `link_readable` | 页面标题与日期真实（2026-08-27），正文嵌入 PDF 附件，不臆测未解析 PDF 细则，保持 `link_readable` |
| `prog-003-2027-ee` | 清华大学 · 电子工程系 | `200` | `link_readable` → `link_readable` | 页面标题与日期真实，正文嵌入 PDF 附件，保持 `link_readable` |
| `prog-041-2027-math` | 复旦大学 · 数学科学学院 | `200` | `link_readable` → `link_readable` | 页面标题与发布日期真实（2026-09-25），正文仅含附件/图床，无虚构材料，保持 `link_readable` |
| `prog-051-2027-cs` | 南京大学 · 计算机学院 | `200` | `link_readable` → `link_readable` | 页面标题与发布日期真实（2026-09-08），材料见 docx/pdf 附件，保持 `link_readable` |
| `prog-051-2027-se` | 南京大学 · 软件学院 | `200` | `link_readable` → `link_readable` | 页面标题与发布日期真实（2026-08-03），正文含附件 PDF，保持 `link_readable` |
| `prog-062-2027-math` | 浙江大学 · 数学科学学院 | `200` | `link_readable` → `link_readable` | 页面标题与发布日期真实（2026-09-10），细则含推荐信附件，保持 `link_readable` |

## 二、全量 33 项审计总表

| 项目 ID | 层级 | `collegeUnitId` | HTTP | 核验状态 | 窗口 / 截止 | 原文直链 |
|---|---|---|---|---|---|---|
| `prog-003-2027-tm` | school | —（校级） | `200` | `verified_content` | 2026-07-28 15:00 | https://yz.tsinghua.edu.cn/info/1024/3234.htm |
| `prog-001-2027-tm` | school | —（校级） | `200` | `verified_content` | 2026-09-08 10:00 | https://admission.pku.edu.cn/docs/20260831123041610549.pdf |
| `prog-002-2027-tm` | school | —（校级） | `200` | `verified_content` | 未明确 | https://pgs.ruc.edu.cn/info/1053/3624.htm |
| `prog-062-2027-tm` | school | —（校级） | `200` | `verified_content` | 2026-09-10 24:00 | http://www.grs.zju.edu.cn/yjszs/2026/0805/c28498a3193539/page.htm |
| `prog-043-2027-tm` | school | —（校级） | `200` | `verified_content` | 未明确 | https://yzb.sjtu.edu.cn/post/3775 |
| `prog-041-2027-tm` | school | —（校级） | `200` | `verified_content` | 2026-08-10 17:00 | https://gsao.fudan.edu.cn/fb/0b/c15014a785163/page.htm |
| `prog-051-2027-tm` | school | —（校级） | `200` | `verified_content` | 2026-09-10 17:00 | https://yzb.nju.edu.cn/d4/57/c47868a840791/page.htm |
| `prog-064-2027-tm` | school | —（校级） | `200` | `link_readable` | 未明确 | https://yz.ustc.edu.cn/column/184 |
| `prog-073-2027-tm` | school | —（校级） | `200` | `verified_content` | 未明确 | https://wdyz.whu.edu.cn/info/1031/8093.htm |
| `prog-074-2027-tm` | school | —（校级） | `200` | `verified_content` | 未明确 | https://gszs.hust.edu.cn/info/1106/4142.htm |
| `prog-084-2027-tm` | school | —（校级） | `200` | `verified_content` | 未明确 | https://graduate.sysu.edu.cn/zsw/article/540 |
| `prog-101-2027-tm` | school | —（校级） | `200` | `verified_content` | 2026-09-14 | https://yz.xjtu.edu.cn/xjtutjms_2027.pdf |
| `prog-037-2027-tm` | school | —（校级） | `—` | `pending_link` | 未明确 | 原文待补 |
| `prog-113-2027-tm` | school | —（校级） | `200` | `verified_content` | 未明确 | https://admission.ucas.ac.cn/ShowArticle/Article/1beb211c-ea0d-4c97-b5ce-61efa7addfcd/1ce07edb-44cc-4973-a974-a5b84626e5e5 |
| `prog-003-2027-cs` | college | `18dcc640…` | `200` | `link_readable` | 2026-07-28 15:00 | https://www.cs.tsinghua.edu.cn/info/1048/7259.htm |
| `prog-003-2027-ee` | college | `c550718a…` | `200` | `link_readable` | 2026-07-28 15:00 | https://www.ee.tsinghua.edu.cn/info/1078/5323.htm |
| `prog-002-2027-eng` | school | —（校级） | `200` | `verified_content` | 2026-09-10 | https://pgs.ruc.edu.cn/info/1053/3621.htm |
| `prog-041-2027-math` | college | `a8e885cb…` | `200` | `link_readable` | 未明确 | https://math.fudan.edu.cn/17/eb/c30286a792555/page.htm |
| `prog-043-2027-ene` | college | `703fa625…` | `200` | `verified_content` | 未明确 | https://yzb.sjtu.edu.cn/post/3777 |
| `prog-051-2027-cs` | college | `b68d068f…` | `200` | `link_readable` | 未明确 | https://cs.nju.edu.cn/dd/ea/c1702a843242/page.htm |
| `prog-051-2027-se` | college | `85260541…` | `200` | `link_readable` | 未明确 | https://software.nju.edu.cn/tzgg/20260803/i406944.html |
| `prog-062-2027-math` | college | `a6b5401e…` | `200` | `link_readable` | 2026-09-10 | http://www.math.zju.edu.cn/2026/0910/c38123a3201126/page.htm |
| `prog-073-2027-cs` | college | `e371b029…` | `200` | `verified_content` | 未明确 | https://cs.whu.edu.cn/info/1071/66091.htm |
| `prog-073-2027-sim` | college | `b0c1cf89…` | `200` | `verified_content` | 未明确 | https://sim.whu.edu.cn/info/6011/115812.htm |
| `prog-101-2027-cs` | college | `20dfbe6e…` | `200` | `verified_content` | 2026-09-14 | http://www.cs.xjtu.edu.cn/info/1233/3989.htm |
| `prog-101-2027-ai` | college | `0183864b…` | `200` | `verified_content` | 2026-09-14 23:59 | https://iair.xjtu.edu.cn/info/1028/4338.htm |
| `prog-101-2027-se` | college | `88085414…` | `200` | `verified_content` | 2026-09-14 | https://se.xjtu.edu.cn/info/1043/3979.htm |
| `prog-101-2027-ee` | college | `25ccd7c0…` | `200` | `verified_content` | 2026-09-14 18:00 | https://ee.xjtu.edu.cn/info/1383/15711.htm |
| `prog-101-2027-me` | college | `9c836161…` | `200` | `verified_content` | 2026-09-14 18:00 | https://mec.xjtu.edu.cn/info/1057/12367.htm |
| `prog-113-2027-ict` | college | `dca393f9…` | `200` | `verified_content` | 2026-09-02 24:00 | https://www.ict.ac.cn/yjsjy/zsxx/sszs/202608/t20260828_8266523.html |
| `prog-113-2027-iscas` | college | `8de856c3…` | `200` | `verified_content` | 未明确 | https://www.iscas.ac.cn/yjsjy/zsxx/202608/t20260811_8259909.html |
| `prog-113-2027-igsnrr` | college | `0b9ed002…` | `200` | `verified_content` | 2026-09-10 | https://igsnrr.cas.cn/yjsjy/tzgg/202608/t20260818_8261798.html |
| `prog-113-2027-rcees` | college | `a8b54737…` | `200` | `verified_content` | 分批次 | https://rcees.cas.cn/tzg/zs/202608/t20260807_8259633.html |

## 后续增补（Batch 21B-1..5 & 21C）

- **结构化项目扩充至 102 项**（`15` 项校级/专项 + `87` 项二级学院与中科院院所，覆盖 `43` 所院校/院所）：
  - 内容核验：`86` 项 `verified_content`、`15` 项 `link_readable`、`1` 项 `pending_link`（哈工大 `prog-037-2027-tm`）。
  - 字段完整度：`101/102` 含官方公告原文直链、`49` 项含高校域名报名系统 URL、`54` 项含明确截止日期、`36` 项含精确时刻、`76` 项含结构化必交材料项。
  - 所有第三方问卷星/腾讯文档采集表仅记于 `sourceNote`，不冒充高校域名 `portalUrl`。
- **哈工大 `prog-037-2027-tm` 新发现线索**：核验哈工大数学学院 `2027` 通知时，其正文引用校级通知 `https://yzb.hit.edu.cn/2026/0717/c22276a397589/page.htm`（实测 HTTP `200`，`40,951` 字符，含 `2027` 与 `免试` 字样）。按 Batch 21A 指示与 `B19A-4` 回归测试约束，当前仍保持 `needs_verify / pending_link`，待确认后可单独提级。
- **官方渠道扩容至 101 所 / 163 条**（`82` 所报名系统 + `81` 所微信公众号，`985` 公众号 `39/39` 全覆盖；其中大连理工 `DUT_1949` 与吉林大学 `jlunewsnet` 如实标注为校级总号）。

