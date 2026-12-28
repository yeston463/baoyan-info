import type { CampusNote, Institution } from "./types";

type RawInstitution = [
  id: string,
  name: string,
  is985: boolean,
  province: string,
  city: string,
  aliases?: string[],
];

/**
 * 教育部两份历史名单逐项对照基线（详见 docs/coverage.md）：
 * - 112 个“211 工程”历史校名
 * - 其中 39 个同时入选“985 工程”（985 为 211 子集，筛选合并去重）
 * 当前状态均为“待核实”，未建立全量来源台账或运行采集。
 */
const RAW_MOE_BASELINE: RawInstitution[] = [
  ["001", "北京大学", true, "北京", "北京", ["北大", "PKU"]],
  ["002", "中国人民大学", true, "北京", "北京", ["人大", "RUC"]],
  ["003", "清华大学", true, "北京", "北京", ["清华", "THU"]],
  ["004", "北京交通大学", false, "北京", "北京", ["北交大", "BJTU"]],
  ["005", "北京工业大学", false, "北京", "北京", ["北工大", "BJUT"]],
  ["006", "北京航空航天大学", true, "北京", "北京", ["北航", "BUAA"]],
  ["007", "北京理工大学", true, "北京", "北京", ["北理工", "BIT"]],
  ["008", "北京科技大学", false, "北京", "北京", ["北科大", "USTB"]],
  ["009", "北京化工大学", false, "北京", "北京", ["北化", "BUCT"]],
  ["010", "北京邮电大学", false, "北京", "北京", ["北邮", "BUPT"]],
  ["011", "中国农业大学", true, "北京", "北京", ["中农大", "CAU"]],
  ["012", "北京林业大学", false, "北京", "北京", ["北林", "BJFU"]],
  ["013", "北京中医药大学", false, "北京", "北京", ["北中医", "BUCM"]],
  ["014", "北京师范大学", true, "北京", "北京", ["北师大", "BNU"]],
  ["015", "北京外国语大学", false, "北京", "北京", ["北外", "BFSU"]],
  ["016", "中国传媒大学", false, "北京", "北京", ["中传", "CUC"]],
  ["017", "中央财经大学", false, "北京", "北京", ["央财", "CUFE"]],
  ["018", "对外经济贸易大学", false, "北京", "北京", ["对外经贸", "贸大", "UIBE"]],
  ["019", "北京体育大学", false, "北京", "北京", ["北体", "BSU"]],
  ["020", "中央音乐学院", false, "北京", "北京", ["央音", "CCOM"]],
  ["021", "中央民族大学", true, "北京", "北京", ["民大", "MUC"]],
  ["022", "中国政法大学", false, "北京", "北京", ["法大", "CUPL"]],
  ["023", "华北电力大学", false, "北京 / 河北", "北京 / 保定", ["华电", "NCEPU"]],
  ["024", "南开大学", true, "天津", "天津", ["南开", "NKU"]],
  ["025", "天津大学", true, "天津", "天津", ["天大", "TJU"]],
  ["026", "天津医科大学", false, "天津", "天津", ["天医", "TMU"]],
  ["027", "河北工业大学", false, "天津 / 河北", "天津", ["河工大", "HEBUT"]],
  ["028", "太原理工大学", false, "山西", "太原", ["太理", "TYUT"]],
  ["029", "内蒙古大学", false, "内蒙古", "呼和浩特", ["内大", "IMU"]],
  ["030", "辽宁大学", false, "辽宁", "沈阳", ["辽大", "LNU"]],
  ["031", "大连理工大学", true, "辽宁", "大连", ["大工", "DLUT"]],
  ["032", "东北大学", true, "辽宁", "沈阳", ["东大", "NEU"]],
  ["033", "大连海事大学", false, "辽宁", "大连", ["海大", "DMU"]],
  ["034", "吉林大学", true, "吉林", "长春", ["吉大", "JLU"]],
  ["035", "延边大学", false, "吉林", "延吉", ["延大", "YBU"]],
  ["036", "东北师范大学", false, "吉林", "长春", ["东北师大", "NENU"]],
  ["037", "哈尔滨工业大学", true, "黑龙江", "哈尔滨", ["哈工大", "HIT"]],
  ["038", "哈尔滨工程大学", false, "黑龙江", "哈尔滨", ["哈工程", "HEU"]],
  ["039", "东北农业大学", false, "黑龙江", "哈尔滨", ["东农", "NEAU"]],
  ["040", "东北林业大学", false, "黑龙江", "哈尔滨", ["东林", "NEFU"]],
  ["041", "复旦大学", true, "上海", "上海", ["复旦", "FDU"]],
  ["042", "同济大学", true, "上海", "上海", ["同济", "TJU"]],
  ["043", "上海交通大学", true, "上海", "上海", ["上交", "交大", "SJTU"]],
  ["044", "华东理工大学", false, "上海", "上海", ["华理", "ECUST"]],
  ["045", "东华大学", false, "上海", "上海", ["东华", "DHU"]],
  ["046", "华东师范大学", true, "上海", "上海", ["华师大", "ECNU"]],
  ["047", "上海外国语大学", false, "上海", "上海", ["上外", "SISU"]],
  ["048", "上海财经大学", false, "上海", "上海", ["上财", "SUFE"]],
  ["049", "上海大学", false, "上海", "上海", ["上大", "SHU"]],
  ["050", "第二军医大学", false, "上海", "上海", ["海军军医大学", "海医大", "SMMU"]],
  ["051", "南京大学", true, "江苏", "南京", ["南大", "NJU"]],
  ["052", "苏州大学", false, "江苏", "苏州", ["苏大", "SUDA"]],
  ["053", "东南大学", true, "江苏", "南京", ["东大", "SEU"]],
  ["054", "南京航空航天大学", false, "江苏", "南京", ["南航", "NUAA"]],
  ["055", "南京理工大学", false, "江苏", "南京", ["南理工", "NJUST"]],
  ["056", "中国矿业大学", false, "江苏 / 北京", "徐州 / 北京", ["矿大", "CUMT", "CUMTB"]],
  ["057", "河海大学", false, "江苏", "南京", ["河海", "HHU"]],
  ["058", "江南大学", false, "江苏", "无锡", ["江南", "JNU"]],
  ["059", "南京农业大学", false, "江苏", "南京", ["南农", "NJAU"]],
  ["060", "中国药科大学", false, "江苏", "南京", ["药大", "CPU"]],
  ["061", "南京师范大学", false, "江苏", "南京", ["南师大", "NNU"]],
  ["062", "浙江大学", true, "浙江", "杭州", ["浙大", "ZJU"]],
  ["063", "安徽大学", false, "安徽", "合肥", ["安大", "AHU"]],
  ["064", "中国科学技术大学", true, "安徽", "合肥", ["中科大", "USTC"]],
  ["065", "合肥工业大学", false, "安徽", "合肥", ["合工大", "HFUT"]],
  ["066", "厦门大学", true, "福建", "厦门", ["厦大", "XMU"]],
  ["067", "福州大学", false, "福建", "福州", ["福大", "FZU"]],
  ["068", "南昌大学", false, "江西", "南昌", ["南大", "NCU"]],
  ["069", "山东大学", true, "山东", "济南", ["山大", "SDU"]],
  ["070", "中国海洋大学", true, "山东", "青岛", ["海大", "OUC"]],
  ["071", "中国石油大学", false, "山东 / 北京", "青岛 / 北京", ["石大", "UPC", "CUP"]],
  ["072", "郑州大学", false, "河南", "郑州", ["郑大", "ZZU"]],
  ["073", "武汉大学", true, "湖北", "武汉", ["武大", "WHU"]],
  ["074", "华中科技大学", true, "湖北", "武汉", ["华科", "HUST"]],
  ["075", "中国地质大学", false, "湖北 / 北京", "武汉 / 北京", ["地大", "CUG", "CUGB"]],
  ["076", "武汉理工大学", false, "湖北", "武汉", ["武理工", "WHUT"]],
  ["077", "华中农业大学", false, "湖北", "武汉", ["华农", "HZAU"]],
  ["078", "华中师范大学", false, "湖北", "武汉", ["华师", "CCNU"]],
  ["079", "中南财经政法大学", false, "湖北", "武汉", ["中南财", "ZUEL"]],
  ["080", "湖南大学", true, "湖南", "长沙", ["湖大", "HNU"]],
  ["081", "中南大学", true, "湖南", "长沙", ["中南", "CSU"]],
  ["082", "湖南师范大学", false, "湖南", "长沙", ["湖南师大", "HUNNU"]],
  ["083", "国防科学技术大学", true, "湖南", "长沙", ["国防科技大学", "国防科大", "NUDT"]],
  ["084", "中山大学", true, "广东", "广州", ["中大", "SYSU"]],
  ["085", "暨南大学", false, "广东", "广州", ["暨大", "JNU"]],
  ["086", "华南理工大学", true, "广东", "广州", ["华工", "SCUT"]],
  ["087", "华南师范大学", false, "广东", "广州", ["华师", "SCNU"]],
  ["088", "广西大学", false, "广西", "南宁", ["西大", "GXU"]],
  ["089", "海南大学", false, "海南", "海口", ["海大", "HNU"]],
  ["090", "四川大学", true, "四川", "成都", ["川大", "SCU"]],
  ["091", "西南交通大学", false, "四川", "成都", ["西南交大", "SWJTU"]],
  ["092", "电子科技大学", true, "四川", "成都", ["成电", "电子科大", "UESTC"]],
  ["093", "四川农业大学", false, "四川", "雅安 / 成都", ["川农", "SICAU"]],
  ["094", "西南财经大学", false, "四川", "成都", ["西财", "SWUFE"]],
  ["095", "重庆大学", true, "重庆", "重庆", ["重大", "CQU"]],
  ["096", "西南大学", false, "重庆", "重庆", ["西大", "SWU"]],
  ["097", "贵州大学", false, "贵州", "贵阳", ["贵大", "GZU"]],
  ["098", "云南大学", false, "云南", "昆明", ["云大", "YNU"]],
  ["099", "西藏大学", false, "西藏", "拉萨", ["藏大", "UTIBET"]],
  ["100", "西北大学", false, "陕西", "西安", ["西大", "NWU"]],
  ["101", "西安交通大学", true, "陕西", "西安", ["西交", "XJTU"]],
  ["102", "西北工业大学", true, "陕西", "西安", ["西工大", "NWPU"]],
  ["103", "西安电子科技大学", false, "陕西", "西安", ["西电", "XIDIAN"]],
  ["104", "长安大学", false, "陕西", "西安", ["长大", "CHD"]],
  ["105", "西北农林科技大学", true, "陕西", "杨凌", ["西农", "NWAFU"]],
  ["106", "陕西师范大学", false, "陕西", "西安", ["陕师大", "SNNU"]],
  ["107", "第四军医大学", false, "陕西", "西安", ["空军军医大学", "空医大", "FMMU"]],
  ["108", "兰州大学", true, "甘肃", "兰州", ["兰大", "LZU"]],
  ["109", "青海大学", false, "青海", "西宁", ["青大", "QHU"]],
  ["110", "宁夏大学", false, "宁夏", "银川", ["宁大", "NXU"]],
  ["111", "新疆大学", false, "新疆", "乌鲁木齐", ["新大", "XJU"]],
  ["112", "石河子大学", false, "新疆", "石河子", ["石大", "SHZU"]],
];

const CAMPUS_EXPANSION_NOTES: Record<string, CampusNote[]> = {
  "023": [
    { name: "北京校部", city: "北京", note: "须与保定校区分别核对接收办法与院系目录" },
    { name: "保定校区", city: "保定", note: "独立研究生院入口，独立核验来源台账" },
  ],
  "037": [
    { name: "哈尔滨校本部", city: "哈尔滨", note: "核对校级统一发布与学院独立栏目" },
    { name: "威海校区", city: "威海", note: "核对校区适用范围及独立发布入口" },
    { name: "深圳校区", city: "深圳", note: "核对独立发布入口与专业目录" },
  ],
  "056": [
    { name: "中国矿业大学（徐州）", city: "徐州", note: "独立招生单位与原文链接，不与北京合并" },
    { name: "中国矿业大学（北京）", city: "北京", note: "独立招生单位与原文链接，不与徐州合并" },
  ],
  "069": [
    { name: "济南校本部", city: "济南", note: "逐一核对院系与附属医院范围" },
    { name: "威海校区", city: "威海", note: "核对独立发布与统一发布证据" },
    { name: "青岛校区", city: "青岛", note: "核对独立发布与统一发布证据" },
  ],
  "071": [
    { name: "中国石油大学（华东）", city: "青岛", note: "独立招生单位，分开匹配院系与批次" },
    { name: "中国石油大学（北京）", city: "北京", note: "独立招生单位及分校区入口需分别核对" },
  ],
  "075": [
    { name: "中国地质大学（武汉）", city: "武汉", note: "独立招生单位，不按相同专业名合并" },
    { name: "中国地质大学（北京）", city: "北京", note: "独立招生单位，不按相同专业名合并" },
  ],
};

const RENAME_NOTES: Record<string, { display: string; note: string }> = {
  "050": {
    display: "海军军医大学（原第二军医大学）",
    note: "核对当年公开招生名称及适用报考对象，不默认所有本科生均符合资格。",
  },
  "083": {
    display: "国防科技大学（原国防科学技术大学）",
    note: "核对当年公开招生名称及地方生／军人资格说明。",
  },
  "107": {
    display: "空军军医大学（原第四军医大学）",
    note: "核对当年公开招生名称及适用报考对象，不默认所有本科生均符合资格。",
  },
};

export const institutions: Institution[] = RAW_MOE_BASELINE.map(
  ([id, canonicalName, moe985, province, city, aliases = []]) => {
    const rename = RENAME_NOTES[id];
    const campusNotes = CAMPUS_EXPANSION_NOTES[id];
    return {
      id,
      canonicalName,
      currentDisplayName: rename?.display,
      aliases,
      province,
      city,
      moe211: true,
      moe985,
      needsMultiCampusCheck: Boolean(campusNotes),
      campusNotes,
      renameNote: rename?.note,
      coverageStatus: "待核实",
      unitCount: null,
      sourceCount: null,
      verifiedSourceCount: 0,
      lastCheckedAt: null,
    };
  },
);

export const BASELINE_STATS = {
  total211: institutions.length,
  total985: institutions.filter((item) => item.moe985).length,
  only211: institutions.filter((item) => !item.moe985).length,
  multiCampusFlagged: institutions.filter((item) => item.needsMultiCampusCheck).length,
  renameFlagged: institutions.filter((item) => Boolean(item.renameNote)).length,
  mappedUnitCount: null as number | null,
  verifiedSourceCount: 0,
  requiredSourceCount: null as number | null,
  pendingReviewCount: null as number | null,
};

export const OBSERVED_SAMPLES = [
  {
    school: "清华大学研招网 · 推荐免试",
    url: "https://yz.tsinghua.edu.cn/zsxx/sszs/tjms.htm",
    finding: "同一招生年度并存报名、接收办法、调剂、手续确认等不同公告；公告年与入学年必须分开记录。",
    observedAt: "2026-12-27",
  },
  {
    school: "清华大学计算机系 · 招生信息与通知公告",
    url: "https://www.cs.tsinghua.edu.cn/zszp/zsxx.htm",
    finding: "同一标题的 2027 年推免考核办法同时出现在两个栏目且正文依赖附件；双栏目都要跟踪，先比对附件再判重。",
    observedAt: "2026-12-27",
  },
  {
    school: "华北电力大学（保定）研究生院",
    url: "https://gs.ncepu.edu.cn/zsxx/tjms/index.htm",
    finding: "与北京校部分别设有推荐免试与专业目录入口；同一历史校名必须保留多条独立发布路径。",
    observedAt: "2026-12-27",
  },
];

export type InstitutionQuery = {
  keyword?: string;
  tier?: "all" | "985" | "only211" | "multiCampus" | "renamed";
  province?: string;
};

export function filterInstitutions(query: InstitutionQuery = {}): Institution[] {
  const keywords = (query.keyword ?? "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const tier = query.tier ?? "all";
  const province = query.province ?? "全部";

  return institutions.filter((item) => {
    const searchable = [
      item.id,
      item.canonicalName,
      item.currentDisplayName ?? "",
      item.province,
      item.city,
      ...item.aliases,
      ...(item.campusNotes?.map((note) => `${note.name} ${note.city}`) ?? []),
    ]
      .join(" ")
      .toLowerCase();

    if (!keywords.every((kw) => searchable.includes(kw))) return false;
    if (tier === "985" && !item.moe985) return false;
    if (tier === "only211" && item.moe985) return false;
    if (tier === "multiCampus" && !item.needsMultiCampusCheck) return false;
    if (tier === "renamed" && !item.renameNote) return false;
    if (province !== "全部" && !item.province.includes(province)) return false;
    return true;
  });
}

export function getProvinceOptions(): string[] {
  const set = new Set<string>();
  for (const item of institutions) {
    for (const part of item.province.split("/")) {
      const clean = part.trim();
      if (clean) set.add(clean);
    }
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, "zh-CN"));
}
