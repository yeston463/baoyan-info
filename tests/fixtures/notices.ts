import {
  computeBatchOfficialStatus,
  DEMO_NOW,
  getBatchCutoffMs,
  isEndedStatus,
  parseBeijingTimestamp,
  pickPrimaryBatch,
  statusSortRank,
} from "../../lib/domain";
import type { Notice, NoticeQuery } from "../../lib/types";

export const DEMO_DATA_VERSION = 2027060702;

/**
 * 虚构演示样例（用于走查检索、多批次、日期精度、延期变更、撤销、待核实与提醒规则）。
 * 真实高校数据须在 P4 采集内核与 shadow mode 验收后接入，本文件不包含任何真实高校通知。
 */
export const notices: Notice[] = [
  {
    id: "yunxiu-cs-summer-2027",
    stableKey: "demo:yunxiu:cs:summer:2028",
    institutionId: null,
    title: "计算机学院优秀大学生夏令营",
    school: "云岫大学",
    schoolAliases: ["云大", "YXU"],
    campus: "主校区",
    unit: "计算机学院",
    city: "杭州",
    province: "浙江",
    phase: "夏令营",
    postedAt: "2027-06-01",
    announcementYear: "2027",
    activityYear: "2027",
    admissionYear: "2028",
    category: "计算机科学与技术、软件工程",
    tier: "985",
    verifiedAt: "2027-06-07 09:45",
    firstSeenAt: "2027-06-06T09:00:00+08:00",
    majors: ["计算机科学与技术", "软件工程", "人工智能"],
    majorCodes: ["081200", "083500", "085404"],
    summary: "面向 2028 届本科毕业生，分第一批（校外直硕/直博）与第二批（人工智能专项），含材料审核与线上综合考核。",
    eligibility: "本科三年级在校生（2028 届毕业生），专业排名或科研表现突出；英语水平按学院细则执行。",
    materials: "个人简历、本科成绩单及排名证明、英语成绩证明、代表性科研或竞赛材料（PDF 合并）。",
    source: "云岫大学计算机学院 · 招生信息",
    sourceUrl: "https://example.edu.cn/admission/yunxiu-cs-summer",
    sourceHealthy: true,
    dataVersion: 4,
    batches: [
      {
        id: "yunxiu-cs-summer-2027-b1",
        label: "第一批（计算机与软件）",
        startAt: "2027-05-25T09:00:00+08:00",
        endAt: "2027-06-08T17:00:00+08:00",
        startExplicit: true,
        datePrecision: "datetime",
        timezone: "Asia/Shanghai",
        deadlineRaw: "2027年6月8日 17:00 截止",
        applyUrl: "https://example.edu.cn/apply/yunxiu-cs-summer-b1",
        majors: ["计算机科学与技术", "软件工程"],
        majorScopeNote: "081200 计算机科学与技术、083500 软件工程",
        cultivationTypes: ["直硕", "直博"],
        version: 2,
        events: [
          {
            id: "ev-yx-b1-apply",
            type: "网上报名",
            startsAt: "2027-05-25T09:00:00+08:00",
            endsAt: "2027-06-08T17:00:00+08:00",
            precision: "datetime",
            rawText: "网上报名：2027年5月25日 09:00 至 6月8日 17:00",
          },
          {
            id: "ev-yx-b1-mail",
            type: "纸质邮寄",
            endsAt: "2027-06-09",
            precision: "date",
            rawText: "纸质材料须于 6 月 9 日前寄达（不替代网报截止）",
          },
          {
            id: "ev-yx-b1-exam",
            type: "考核面试",
            startsAt: "2027-06-15T08:30:00+08:00",
            endsAt: "2027-06-16T18:00:00+08:00",
            precision: "datetime",
            rawText: "线上综合考核：6 月 15 日至 16 日",
          },
        ],
      },
      {
        id: "yunxiu-cs-summer-2027-b2",
        label: "第二批（人工智能专项）",
        startAt: "2027-06-01T09:00:00+08:00",
        endAt: "2027-06-11T17:00:00+08:00",
        startExplicit: true,
        datePrecision: "datetime",
        timezone: "Asia/Shanghai",
        deadlineRaw: "经补充通知延期至 2027年6月11日 17:00",
        applyUrl: "https://example.edu.cn/apply/yunxiu-cs-summer-b2",
        majors: ["人工智能", "计算机科学与技术"],
        majorScopeNote: "仅限人工智能研究院联合培养方向",
        cultivationTypes: ["直博"],
        version: 3,
        events: [
          {
            id: "ev-yx-b2-apply",
            type: "网上报名",
            startsAt: "2027-06-01T09:00:00+08:00",
            endsAt: "2027-06-11T17:00:00+08:00",
            precision: "datetime",
            rawText: "网上报名延期至 2027年6月11日 17:00（原 6 月 8 日 17:00）",
          },
          {
            id: "ev-yx-b2-exam",
            type: "考核面试",
            startsAt: "2027-06-21T09:00:00+08:00",
            precision: "datetime",
            rawText: "专项面试暂定 6 月 21 日上午",
          },
        ],
      },
    ],
    changeRecords: [
      {
        id: "chg-yx-b2-extend",
        batchId: "yunxiu-cs-summer-2027-b2",
        kind: "延期",
        fieldLabel: "网上报名截止",
        oldValue: "2027-06-08 17:00",
        newValue: "2027-06-11 17:00",
        changedAt: "2027-06-07 09:30",
        summary: "学院发布补充通知，第二批（人工智能专项）报名截止唯一指向原批次延期 3 天；第一批时间不变。",
        sourceUrl: "https://example.edu.cn/admission/yunxiu-cs-summer-extend",
        verified: true,
      },
    ],
    relatedAnnouncements: [
      {
        id: "rel-yx-1",
        title: "关于第二批人工智能专项夏令营延长报名时间的通知",
        relation: "延期公告",
        postedAt: "2027-06-07",
        source: "云岫大学计算机学院 · 通知公告",
        sourceUrl: "https://example.edu.cn/admission/yunxiu-cs-summer-extend",
        note: "已关联并自动更新第二批截止时间。",
      },
      {
        id: "rel-yx-2",
        title: "云岫大学 2028 年接收推荐免试研究生工作总则（演示）",
        relation: "接收办法",
        postedAt: "2027-05-18",
        source: "云岫大学研究生院 · 推免专栏",
        sourceUrl: "https://example.edu.cn/gs/rules-2028",
      },
    ],
  },
  {
    id: "songting-data-summer-2027",
    stableKey: "demo:songting:data:summer:2028",
    institutionId: null,
    title: "数据科学学院夏令营招募",
    school: "松汀理工大学",
    schoolAliases: ["松汀理工", "STUT"],
    campus: "南校区",
    unit: "数据科学学院",
    city: "南京",
    province: "江苏",
    phase: "夏令营",
    postedAt: "2027-05-29",
    announcementYear: "2027",
    activityYear: "2027",
    admissionYear: "2028",
    category: "计算机科学与技术、数据科学、统计学",
    tier: "211",
    verifiedAt: "2027-06-06 16:20",
    firstSeenAt: "2027-06-05T14:10:00+08:00",
    majors: ["计算机科学与技术", "数据科学", "统计学"],
    majorCodes: ["081200", "071400"],
    summary: "原文仅写“截至 6 月 10 日”而未注明具体时刻，按当日有效、次日零时截止处理，不做秒级倒计时。",
    eligibility: "接收计算机、数学、统计学等相关专业 2028 届本科生。",
    materials: "系统填写报名表并上传成绩单与佐证材料。",
    source: "松汀理工大学数据科学学院 · 通知公告",
    sourceUrl: "https://example.edu.cn/admission/songting-data-summer",
    sourceHealthy: true,
    dataVersion: 1,
    batches: [
      {
        id: "songting-data-summer-2027-b1",
        label: "统一批次",
        startAt: null,
        endAt: "2027-06-10",
        startExplicit: false,
        datePrecision: "date",
        timezone: "Asia/Shanghai",
        deadlineRaw: "报名材料截至 2027年6月10日（未注明具体时刻）",
        applyUrl: "https://example.edu.cn/apply/songting-data-summer",
        majors: ["计算机科学与技术", "数据科学", "统计学"],
        cultivationTypes: ["直硕"],
        version: 1,
        events: [
          {
            id: "ev-st-b1-apply",
            type: "网上报名",
            endsAt: "2027-06-10",
            precision: "date",
            rawText: "截至 2027年6月10日（原文未注明时分）",
          },
          {
            id: "ev-st-b1-exam",
            type: "考核面试",
            startsAt: "2027-06-22",
            precision: "date",
            rawText: "入营名单与考核日程预计 6 月 22 日前后公布",
          },
        ],
      },
    ],
    changeRecords: [],
    relatedAnnouncements: [],
  },
  {
    id: "xiyuan-cs-pre-2027",
    stableKey: "demo:xiyuan:cs:pre:2028",
    institutionId: null,
    title: "计算机系推免生预报名",
    school: "溪原大学",
    schoolAliases: ["溪大"],
    campus: "西校区",
    unit: "计算机系",
    city: "武汉",
    province: "湖北",
    phase: "预推免",
    postedAt: "2027-06-02",
    announcementYear: "2027",
    activityYear: "2027",
    admissionYear: "2028",
    category: "计算机科学与技术",
    tier: "双一流",
    verifiedAt: "2027-06-07 08:10",
    firstSeenAt: "2027-06-06T08:10:00+08:00",
    majors: ["计算机科学与技术"],
    majorCodes: ["081200"],
    summary: "原文明确“招满即止”，未给出固定截止日期；不生成虚构日历格或临期提醒。",
    eligibility: "拟取得所在高校推免资格的计算机相关专业本科生。",
    materials: "原文未说明纸质材料要求，网上填报简历与成绩单即可。",
    source: "溪原大学计算机系 · 招生信息",
    sourceUrl: "https://example.edu.cn/admission/xiyuan-cs-pre",
    sourceHealthy: true,
    dataVersion: 1,
    batches: [
      {
        id: "xiyuan-cs-pre-2027-b1",
        label: "滚动审核批次",
        startAt: "2027-06-02T00:00:00+08:00",
        endAt: null,
        startExplicit: true,
        datePrecision: "rolling",
        timezone: "Asia/Shanghai",
        deadlineRaw: "即日起接受报名，额满即止",
        rollingNote: "无固定截止日期，建议向院系确认剩余名额。",
        majors: ["计算机科学与技术"],
        cultivationTypes: ["直硕", "直博"],
        version: 1,
        events: [
          {
            id: "ev-xy-b1-apply",
            type: "网上报名",
            precision: "rolling",
            rawText: "即日起接受报名，招满即止",
          },
        ],
      },
    ],
    changeRecords: [],
    relatedAnnouncements: [],
  },
  {
    id: "nanshan-optics-summer-2027",
    stableKey: "demo:nanshan:optics:summer:2028",
    institutionId: null,
    title: "光电工程学院暑期学术营报名通知",
    school: "南山科技大学",
    schoolAliases: ["南山科大"],
    campus: "本部",
    unit: "光电工程学院",
    city: "成都",
    province: "四川",
    phase: "夏令营",
    postedAt: "2027-06-04",
    announcementYear: "2027",
    activityYear: "2027",
    admissionYear: "2028",
    category: "光学工程、电子信息",
    tier: "211",
    verifiedAt: "2027-06-07 09:05",
    firstSeenAt: "2027-06-05T11:20:00+08:00",
    majors: ["光学工程", "电子信息"],
    majorCodes: ["080300", "085400"],
    summary: "同时注明“招满即止，最晚至 6 月 20 日”；按最晚日期入日历并提醒可能提前结束。",
    eligibility: "光学、物理、电子信息类 2028 届本科生。",
    materials: "申请表、成绩单与导师推荐意见（可选）。",
    source: "南山科技大学光电工程学院 · 招生栏目",
    sourceUrl: "https://example.edu.cn/admission/nanshan-optics-summer",
    sourceHealthy: true,
    dataVersion: 1,
    batches: [
      {
        id: "nanshan-optics-summer-2027-b1",
        label: "滚动截止（最晚 06-20）",
        startAt: "2027-06-04T09:00:00+08:00",
        endAt: "2027-06-20",
        startExplicit: true,
        datePrecision: "rolling_until",
        timezone: "Asia/Shanghai",
        deadlineRaw: "招满即止，最晚至 2027年6月20日",
        rollingNote: "保留两条限制：可能提前额满，且最晚截止至 6 月 20 日。",
        applyUrl: "https://example.edu.cn/apply/nanshan-optics",
        majors: ["光学工程", "电子信息"],
        cultivationTypes: ["直硕", "硕博连读"],
        version: 1,
        events: [
          {
            id: "ev-ns-b1-apply",
            type: "网上报名",
            endsAt: "2027-06-20",
            precision: "rolling_until",
            rawText: "招满即止，最晚至 6 月 20 日",
          },
        ],
      },
    ],
    changeRecords: [],
    relatedAnnouncements: [],
  },
  {
    id: "beiyuan-ai-pre-2027",
    stableKey: "demo:beiyuan:ai:pre:2028",
    institutionId: null,
    title: "人工智能研究院 2028 年预推免报名通知",
    school: "北原大学",
    schoolAliases: ["北原"],
    campus: "北京校区",
    unit: "人工智能研究院",
    city: "北京",
    province: "北京",
    phase: "预推免",
    postedAt: "2027-06-03",
    announcementYear: "2027",
    activityYear: "2027",
    admissionYear: "2028",
    category: "人工智能、计算机科学与技术",
    tier: "985",
    verifiedAt: "2027-06-07 10:12",
    firstSeenAt: "2027-06-05T15:00:00+08:00",
    majors: ["人工智能", "计算机科学与技术"],
    majorCodes: ["085410", "081200"],
    summary: "报名窗口将于 6 月 12 日 09:00 开放，6 月 19 日 18:00 截止；同校保定校区另有独立通知，不合并展示。",
    eligibility: "国内外高校 2028 届优秀本科生，鼓励跨学科申请。",
    materials: "研究计划（1500 字内）、成绩单、两封专家推荐信。",
    source: "北原大学人工智能研究院（北京） · 招生栏目",
    sourceUrl: "https://example.edu.cn/admission/beiyuan-ai-pre-bj",
    sourceHealthy: true,
    dataVersion: 1,
    batches: [
      {
        id: "beiyuan-ai-pre-2027-b1",
        label: "北京校区预推免",
        startAt: "2027-06-12T09:00:00+08:00",
        endAt: "2027-06-19T18:00:00+08:00",
        startExplicit: true,
        datePrecision: "datetime",
        timezone: "Asia/Shanghai",
        deadlineRaw: "2027年6月12日 09:00 — 6月19日 18:00",
        applyUrl: "https://example.edu.cn/apply/beiyuan-ai-bj",
        majors: ["人工智能", "计算机科学与技术"],
        cultivationTypes: ["直硕", "直博"],
        version: 1,
        events: [
          {
            id: "ev-by-b1-apply",
            type: "网上报名",
            startsAt: "2027-06-12T09:00:00+08:00",
            endsAt: "2027-06-19T18:00:00+08:00",
            precision: "datetime",
            rawText: "网报时间：6 月 12 日 09:00 至 6 月 19 日 18:00",
          },
          {
            id: "ev-by-b1-confirm",
            type: "系统确认",
            endsAt: "2027-06-28T17:00:00+08:00",
            precision: "datetime",
            rawText: "考核通过者须于 6 月 28 日 17:00 前完成意向确认",
          },
        ],
      },
    ],
    changeRecords: [],
    relatedAnnouncements: [
      {
        id: "rel-by-baoding",
        title: "北原大学（保定）智能信息学院预推免通知（独立校区）",
        relation: "院系细则",
        postedAt: "2027-06-04",
        source: "北原大学（保定）研究生院",
        sourceUrl: "https://example.edu.cn/admission/beiyuan-ai-pre-bd",
        note: "独立招生校区，已在检索列表中单列。",
      },
    ],
  },
  {
    id: "beiyuan-baoding-ai-pre-2027",
    stableKey: "demo:beiyuan-baoding:smart:pre:2028",
    institutionId: null,
    title: "智能信息学院预推免报名通知（保定校区）",
    school: "北原大学",
    schoolAliases: ["北原"],
    campus: "保定校区",
    unit: "智能信息学院",
    city: "保定",
    province: "河北",
    phase: "预推免",
    postedAt: "2027-06-04",
    announcementYear: "2027",
    activityYear: "2027",
    admissionYear: "2028",
    category: "人工智能、软件工程",
    tier: "985",
    verifiedAt: "2027-06-07 09:20",
    firstSeenAt: "2027-06-06T12:00:00+08:00",
    majors: ["人工智能", "软件工程"],
    majorCodes: ["085410", "083500"],
    summary: "演示同校多校区独立发布场景：可与北京校区汇总检索，也可按地区/校区单独筛选。",
    eligibility: "2028 届本科毕业生，具体名额以保定校区当年目录为准。",
    materials: "电子版成绩单与获奖证明。",
    source: "北原大学（保定）智能信息学院 · 通知公告",
    sourceUrl: "https://example.edu.cn/admission/beiyuan-ai-pre-bd",
    sourceHealthy: true,
    dataVersion: 1,
    batches: [
      {
        id: "beiyuan-baoding-ai-pre-2027-b1",
        label: "保定校区独立批次",
        startAt: "2027-06-04T09:00:00+08:00",
        endAt: "2027-06-14T18:00:00+08:00",
        startExplicit: true,
        datePrecision: "datetime",
        timezone: "Asia/Shanghai",
        deadlineRaw: "2027年6月14日 18:00 截止",
        applyUrl: "https://example.edu.cn/apply/beiyuan-ai-bd",
        majors: ["人工智能", "软件工程"],
        cultivationTypes: ["直硕"],
        version: 1,
        events: [
          {
            id: "ev-bybd-apply",
            type: "网上报名",
            startsAt: "2027-06-04T09:00:00+08:00",
            endsAt: "2027-06-14T18:00:00+08:00",
            precision: "datetime",
            rawText: "2027年6月14日 18:00 截止",
          },
        ],
      },
    ],
    changeRecords: [],
    relatedAnnouncements: [],
  },
  {
    id: "qinghe-software-formal-2027",
    stableKey: "demo:qinghe:software:formal:2028",
    institutionId: null,
    title: "软件学院接收推荐免试研究生办法",
    school: "清河大学",
    schoolAliases: ["清河"],
    campus: "主校区",
    unit: "软件学院",
    city: "上海",
    province: "上海",
    phase: "正式推免",
    postedAt: "2027-06-03",
    announcementYear: "2027",
    activityYear: "2027",
    admissionYear: "2028",
    category: "软件工程",
    tier: "211",
    verifiedAt: "2027-06-07 10:06",
    firstSeenAt: "2027-06-04T10:00:00+08:00",
    majors: ["软件工程"],
    majorCodes: ["083500"],
    summary: "已发现接收办法，但附件中两个截止日期归属不清，暂标“时间待核实”并暂停临期提醒。",
    eligibility: "拟获得推荐免试资格的优秀应届本科毕业生。",
    materials: "详见原文附件（待人工复核确认附件可读性）。",
    source: "清河大学软件学院 · 通知公告",
    sourceUrl: "https://example.edu.cn/admission/qinghe-software-formal",
    sourceHealthy: false,
    sourceWarning: "原文附件存在两处不一致日期，已进入人工审核队列；暂停自动提醒，不推断已截止。",
    dataVersion: 2,
    batches: [
      {
        id: "qinghe-software-formal-2027-b1",
        label: "正式推免（时间核实中）",
        startAt: null,
        endAt: null,
        startExplicit: false,
        datePrecision: "unknown",
        timezone: "Asia/Shanghai",
        deadlineRaw: "附件出现“9月15日”与“9月18日”两处表述，归属待核实",
        pausedReview: true,
        uncertaintyReason: "校级与院系附件日期冲突，已暂停临期提醒",
        majors: ["软件工程"],
        cultivationTypes: ["直硕", "未说明"],
        version: 2,
        events: [],
      },
    ],
    changeRecords: [
      {
        id: "chg-qh-conflict",
        batchId: "qinghe-software-formal-2027-b1",
        kind: "时间待核实",
        fieldLabel: "网上报名截止",
        oldValue: "未定",
        newValue: "时间冲突，复核中",
        changedAt: "2027-06-07 09:50",
        summary: "校级汇总页写 9 月 15 日，院系 PDF 附件写 9 月 18 日，已暂停对应排期等待运营复核。",
        sourceUrl: "https://example.edu.cn/admission/qinghe-software-formal",
        verified: false,
      },
    ],
    relatedAnnouncements: [
      {
        id: "rel-qh-repost",
        title: "清河大学软件学院 2028 年接收推免办法（校级转载）",
        relation: "转载出处",
        postedAt: "2027-06-03",
        source: "清河大学研究生院 · 招生栏目",
        sourceUrl: "https://example.edu.cn/gs/qinghe-software-repost",
      },
    ],
  },
  {
    id: "donglin-cs-winter-2027",
    stableKey: "demo:donglin:cs:winter:2028",
    institutionId: null,
    title: "计算机学院优秀本科生冬令营活动通知",
    school: "东临大学",
    schoolAliases: ["东临"],
    campus: "主校区",
    unit: "计算机学院",
    city: "广州",
    province: "广东",
    phase: "冬令营",
    postedAt: "2027-06-03",
    announcementYear: "2027",
    activityYear: "2027",
    admissionYear: "2028",
    category: "计算机科学与技术、网络空间安全",
    tier: "双一流",
    verifiedAt: "2027-06-07 09:18",
    firstSeenAt: "2027-06-06T09:18:00+08:00",
    majors: ["计算机科学与技术", "网络空间安全"],
    majorCodes: ["081200", "083900"],
    summary: "活动安排、材料清单和报名入口已在学院原文中公布。",
    eligibility: "2028 届计算机、网安、数学及相关专业本科生。",
    materials: "个人陈述、成绩单、竞赛或论文证明。",
    source: "东临大学计算机学院 · 招生信息",
    sourceUrl: "https://example.edu.cn/admission/donglin-cs-winter",
    sourceHealthy: true,
    dataVersion: 1,
    batches: [
      {
        id: "donglin-cs-winter-2027-b1",
        label: "冬令营批次",
        startAt: "2027-06-03T08:00:00+08:00",
        endAt: "2027-06-24T12:00:00+08:00",
        startExplicit: true,
        datePrecision: "datetime",
        timezone: "Asia/Shanghai",
        deadlineRaw: "2027年6月24日 12:00 截止",
        applyUrl: "https://example.edu.cn/apply/donglin-cs-winter",
        majors: ["计算机科学与技术", "网络空间安全"],
        cultivationTypes: ["直硕", "直博"],
        version: 1,
        events: [
          {
            id: "ev-dl-b1-apply",
            type: "网上报名",
            startsAt: "2027-06-03T08:00:00+08:00",
            endsAt: "2027-06-24T12:00:00+08:00",
            precision: "datetime",
            rawText: "报名截止：2027年6月24日 12:00",
          },
        ],
      },
    ],
    changeRecords: [],
    relatedAnnouncements: [],
  },
  {
    id: "moshan-math-2026-for-2027",
    stableKey: "demo:moshan:math:formal:2027",
    institutionId: null,
    title: "数学科学学院 2027 年接收推免研究生工作细则",
    school: "墨山大学",
    schoolAliases: ["墨大"],
    campus: "主校区",
    unit: "数学科学学院",
    city: "西安",
    province: "陕西",
    phase: "正式推免",
    postedAt: "2026-09-05",
    announcementYear: "2026",
    activityYear: "2026",
    admissionYear: "2027",
    category: "数学、统计学",
    tier: "985",
    verifiedAt: "2026-09-20 14:00",
    firstSeenAt: "2026-09-05T15:30:00+08:00",
    majors: ["数学", "统计学"],
    majorCodes: ["070100", "071400"],
    summary: "演示公告年（2026）与入学年（2027）分开存储与筛选的场景，且当前已截止（默认隐藏，勾选“含已结束”可见）。",
    eligibility: "2027 届拟获推免资格本科生。",
    materials: "教育部推免服务系统填报及院系要求材料。",
    source: "墨山大学数学科学学院 · 通知公告",
    sourceUrl: "https://example.edu.cn/admission/moshan-math-2027",
    sourceHealthy: true,
    dataVersion: 1,
    batches: [
      {
        id: "moshan-math-2026-for-2027-b1",
        label: "正式推免批次",
        startAt: "2026-09-10T00:00:00+08:00",
        endAt: "2026-09-25T17:00:00+08:00",
        startExplicit: true,
        datePrecision: "datetime",
        timezone: "Asia/Shanghai",
        deadlineRaw: "2026年9月25日 17:00 截止",
        majors: ["数学", "统计学"],
        cultivationTypes: ["直硕", "直博"],
        version: 1,
        events: [
          {
            id: "ev-ms-apply",
            type: "网上报名",
            startsAt: "2026-09-10T00:00:00+08:00",
            endsAt: "2026-09-25T17:00:00+08:00",
            precision: "datetime",
            rawText: "2026年9月25日 17:00 截止",
          },
        ],
      },
    ],
    changeRecords: [],
    relatedAnnouncements: [],
  },
  {
    id: "jiangnan-demo-cancelled-2027",
    stableKey: "demo:linze:bio:supplement:2028",
    institutionId: null,
    title: "生命科学学院暑期科研体验营（已撤销）",
    school: "临泽大学",
    schoolAliases: ["临大"],
    campus: "东校区",
    unit: "生命科学学院",
    city: "上海",
    province: "上海",
    phase: "补报名",
    postedAt: "2027-05-30",
    announcementYear: "2027",
    activityYear: "2027",
    admissionYear: "2028",
    category: "生物学、生物医学工程",
    tier: "211",
    verifiedAt: "2027-06-07 08:40",
    firstSeenAt: "2027-06-01T10:00:00+08:00",
    majors: ["生物学", "生物医学工程"],
    majorCodes: ["071000", "083100"],
    summary: "学院已发布正式撤销公告，保留版本与说明；已移出有效日历并停止所有临期提醒。",
    eligibility: "原面向 2028 届生命科学相关专业本科生。",
    materials: "无（项目已撤销）。",
    source: "临泽大学生命科学学院 · 通知公告",
    sourceUrl: "https://example.edu.cn/admission/linze-bio-cancelled",
    sourceHealthy: true,
    dataVersion: 2,
    batches: [
      {
        id: "linze-bio-2027-b1",
        label: "原定批次（已撤销）",
        startAt: "2027-05-30T09:00:00+08:00",
        endAt: "2027-06-15T17:00:00+08:00",
        startExplicit: true,
        datePrecision: "datetime",
        timezone: "Asia/Shanghai",
        deadlineRaw: "原定 2027年6月15日，已于 6 月 6 日正式撤销",
        cancelled: true,
        majors: ["生物学", "生物医学工程"],
        cultivationTypes: ["直硕"],
        version: 2,
        events: [],
      },
    ],
    changeRecords: [
      {
        id: "chg-lz-cancel",
        batchId: "linze-bio-2027-b1",
        kind: "撤销",
        fieldLabel: "项目状态",
        oldValue: "报名中",
        newValue: "已撤销",
        changedAt: "2027-06-06 16:00",
        summary: "因实验室暑期场地调整，学院正式取消本次体验营，后续预推免安排另行通知。",
        sourceUrl: "https://example.edu.cn/admission/linze-bio-cancelled",
        verified: true,
      },
    ],
    relatedAnnouncements: [],
  },
  {
    id: "yunxiu-reference-guide-2027",
    stableKey: "demo:yunxiu:gs:guide:2028",
    institutionId: null,
    title: "2028 年接收推荐免试研究生工作参考办法",
    school: "云岫大学",
    schoolAliases: ["云大", "YXU"],
    campus: "主校区",
    unit: "研究生院",
    city: "杭州",
    province: "浙江",
    phase: "正式推免",
    postedAt: "2027-05-18",
    announcementYear: "2027",
    activityYear: "2027",
    admissionYear: "2028",
    category: "全校范围（仅参考公告）",
    tier: "985",
    verifiedAt: "2027-06-05 11:00",
    firstSeenAt: "2027-05-19T09:00:00+08:00",
    majors: ["全校开放（以各学院细则为准）"],
    summary: "仅有校级总则、无具体报名窗口，作为“参考公告”单列，不生成虚构报名任务。",
    eligibility: "拟取得推荐免试资格的优秀应届本科毕业生。",
    materials: "以各招生学院发布的正式细则为准。",
    source: "云岫大学研究生院 · 推免专栏",
    sourceUrl: "https://example.edu.cn/gs/rules-2028",
    sourceHealthy: true,
    isReferenceOnly: true,
    dataVersion: 1,
    batches: [
      {
        id: "yunxiu-reference-guide-2027-b1",
        label: "参考公告（无报名时段）",
        startAt: null,
        endAt: null,
        startExplicit: false,
        datePrecision: "unknown",
        timezone: "Asia/Shanghai",
        deadlineRaw: "仅接收办法，不含报名截止日期",
        majors: ["全校开放（以各学院细则为准）"],
        cultivationTypes: ["直硕", "直博"],
        version: 1,
        events: [],
      },
    ],
    changeRecords: [],
    relatedAnnouncements: [],
  },
];

export function filterNotices(query: NoticeQuery = {}, now: Date = DEMO_NOW): Notice[] {
  const keywords = (query.keyword ?? "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const tab = query.tab ?? "all";
  const sort = query.sort ?? "default";
  const recentCutoff = now.getTime() - 72 * 60 * 60 * 1000;
  const includeEnded = Boolean(query.includeEnded);

  const filtered = notices.filter((notice) => {
    const isRef = Boolean(notice.isReferenceOnly);
    if (tab === "reference") {
      if (!isRef) return false;
    } else if (isRef) {
      return false;
    }

    const primary = pickPrimaryBatch(notice, now);
    const allBatchStatuses = notice.batches.map((b) => computeBatchOfficialStatus(b, now));
    const allEnded = allBatchStatuses.every(isEndedStatus);

    if (tab !== "reference" && !includeEnded && allEnded) {
      return false;
    }

    if (tab === "open" && !allBatchStatuses.some((s) => s === "报名中" || s === "开始时间未说明")) {
      return false;
    }

    if (tab === "recent") {
      const seenMs = parseBeijingTimestamp(notice.firstSeenAt);
      if (seenMs < recentCutoff) return false;
    }

    if (query.phases && query.phases.length > 0 && !query.phases.includes(notice.phase)) {
      return false;
    }

    if (query.statuses && query.statuses.length > 0) {
      const matchesStatus = allBatchStatuses.some((s) => query.statuses!.includes(s));
      if (!matchesStatus && !query.statuses.includes(primary.status)) return false;
    }

    if (query.tier && query.tier !== "全部") {
      if (query.tier === "985" && notice.tier !== "985") return false;
      if (query.tier === "211" && notice.tier !== "211" && notice.tier !== "985") return false;
      if (query.tier === "仅211非985" && notice.tier !== "211") return false;
      if (query.tier === "双一流" && notice.tier !== "双一流") return false;
    }

    if (query.cities && query.cities.length > 0 && !query.cities.includes(notice.city)) {
      return false;
    }

    if (query.cultivation && query.cultivation.length > 0) {
      const hasCultivation = notice.batches.some((b) =>
        b.cultivationTypes.some((c) => query.cultivation!.includes(c)),
      );
      if (!hasCultivation) return false;
    }

    if (
      query.announcementYear &&
      query.announcementYear !== "全部" &&
      notice.announcementYear !== query.announcementYear
    ) {
      return false;
    }

    if (query.admissionYear && query.admissionYear !== "全部") {
      if (!notice.admissionYear || notice.admissionYear !== query.admissionYear) return false;
    }

    if (keywords.length > 0) {
      const searchable = [
        notice.title,
        notice.school,
        ...(notice.schoolAliases ?? []),
        notice.campus,
        notice.unit,
        notice.city,
        notice.province,
        notice.category,
        ...notice.majors,
        ...(notice.majorCodes ?? []),
        ...notice.batches.map((b) => b.label),
      ]
        .join(" ")
        .toLowerCase();

      if (!keywords.every((kw) => searchable.includes(kw))) return false;
    }

    return true;
  });

  return filtered.sort((left, right) => {
    if (sort === "latest") {
      const diff = parseBeijingTimestamp(right.postedAt) - parseBeijingTimestamp(left.postedAt);
      return diff || left.id.localeCompare(right.id);
    }

    const leftPrimary = pickPrimaryBatch(left, now);
    const rightPrimary = pickPrimaryBatch(right, now);

    if (sort === "deadline") {
      const leftCutoff = getBatchCutoffMs(leftPrimary.batch);
      const rightCutoff = getBatchCutoffMs(rightPrimary.batch);
      if (leftCutoff === null && rightCutoff === null) return left.id.localeCompare(right.id);
      if (leftCutoff === null) return 1;
      if (rightCutoff === null) return -1;
      return leftCutoff - rightCutoff || left.id.localeCompare(right.id);
    }

    // default sort: status priority group -> deadline asc -> postedAt desc -> id
    const rankDiff = statusSortRank(leftPrimary.status) - statusSortRank(rightPrimary.status);
    if (rankDiff !== 0) return rankDiff;

    const leftCutoff = getBatchCutoffMs(leftPrimary.batch) ?? Number.MAX_SAFE_INTEGER;
    const rightCutoff = getBatchCutoffMs(rightPrimary.batch) ?? Number.MAX_SAFE_INTEGER;
    if (leftCutoff !== rightCutoff) return leftCutoff - rightCutoff;

    const postedDiff = parseBeijingTimestamp(right.postedAt) - parseBeijingTimestamp(left.postedAt);
    return postedDiff || left.id.localeCompare(right.id);
  });
}

export function getNotice(id: string): Notice | undefined {
  return notices.find((notice) => notice.id === id);
}

export function getNoticeAndBatch(noticeId: string, batchId: string) {
  const notice = getNotice(noticeId);
  if (!notice) return undefined;
  const batch = notice.batches.find((item) => item.id === batchId) ?? notice.batches[0];
  return { notice, batch };
}

export function getAllCityOptions(): string[] {
  return Array.from(new Set(notices.map((n) => n.city))).sort((a, b) => a.localeCompare(b, "zh-CN"));
}

export function getAllAnnouncementYears(): string[] {
  return Array.from(new Set(notices.map((n) => n.announcementYear))).sort((a, b) => b.localeCompare(a));
}

export function getAllAdmissionYears(): string[] {
  return Array.from(
    new Set(notices.map((n) => n.admissionYear).filter((y): y is string => Boolean(y))),
  ).sort((a, b) => b.localeCompare(a));
}

export function getNextUrgentDeadline(now: Date = DEMO_NOW) {
  const candidates = notices
    .filter((n) => !n.isReferenceOnly)
    .flatMap((notice) =>
      notice.batches.map((batch) => ({
        notice,
        batch,
        status: computeBatchOfficialStatus(batch, now),
        cutoffMs: getBatchCutoffMs(batch),
      })),
    )
    .filter(
      (item) =>
        !isEndedStatus(item.status) &&
        item.status !== "时间待核实" &&
        item.cutoffMs !== null &&
        item.cutoffMs > now.getTime(),
    )
    .sort((a, b) => (a.cutoffMs ?? 0) - (b.cutoffMs ?? 0));

  return candidates[0] ?? null;
}
