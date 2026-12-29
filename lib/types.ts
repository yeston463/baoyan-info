export type NoticePhase = "夏令营" | "冬令营" | "预推免" | "正式推免" | "补报名";

export type DatePrecision =
  | "datetime"
  | "date"
  | "rolling"
  | "rolling_until"
  | "unknown";

export type OfficialStatus =
  | "报名中"
  | "开始时间未说明"
  | "未开始"
  | "招满即止"
  | "时间待核实"
  | "已截止"
  | "已撤销"
  | "已满";

export type CultivationType = "直硕" | "直博" | "硕博连读" | "未说明";

export type NoticeTier = "985" | "211" | "双一流";

export type NoticeEventType =
  | "网上报名"
  | "材料提交"
  | "纸质邮寄"
  | "考核面试"
  | "系统确认"
  | "其他";

export type NoticeEvent = {
  id: string;
  type: NoticeEventType;
  label?: string;
  startsAt?: string;
  endsAt?: string;
  precision: DatePrecision;
  rawText: string;
};

export type ChangeEventKind =
  | "延期"
  | "提前截止"
  | "撤销"
  | "招满"
  | "入口变更"
  | "时间待核实"
  | "补充说明";

export type ChangeRecord = {
  id: string;
  batchId?: string;
  kind: ChangeEventKind;
  fieldLabel: string;
  oldValue: string;
  newValue: string;
  changedAt: string;
  summary: string;
  sourceUrl: string;
  verified: boolean;
};

export type RelatedAnnouncement = {
  id: string;
  title: string;
  relation: "接收办法" | "院系细则" | "补充通知" | "转载出处" | "延期公告";
  postedAt: string;
  source: string;
  sourceUrl: string;
  note?: string;
};

export type NoticeBatch = {
  id: string;
  label: string;
  startAt: string | null;
  endAt: string | null;
  startExplicit: boolean;
  datePrecision: DatePrecision;
  timezone: "Asia/Shanghai";
  deadlineRaw: string;
  rollingNote?: string;
  cancelled?: boolean;
  filled?: boolean;
  pausedReview?: boolean;
  uncertaintyReason?: string;
  applyUrl?: string;
  majors: string[];
  majorScopeNote?: string;
  cultivationTypes: CultivationType[];
  events: NoticeEvent[];
  version: number;
};

export type Notice = {
  id: string;
  stableKey: string;
  institutionId: string | null;
  title: string;
  school: string;
  schoolAliases?: string[];
  campus: string;
  unit: string;
  city: string;
  province: string;
  phase: NoticePhase;
  postedAt: string;
  announcementYear: string;
  activityYear: string;
  admissionYear: string | null;
  category: string;
  tier: NoticeTier;
  verifiedAt: string;
  firstSeenAt: string;
  majors: string[];
  majorCodes?: string[];
  summary: string;
  eligibility: string;
  materials: string;
  source: string;
  sourceUrl: string;
  sourceHealthy?: boolean;
  sourceWarning?: string;
  isReferenceOnly?: boolean;
  dataVersion: number;
  batches: NoticeBatch[];
  changeRecords: ChangeRecord[];
  relatedAnnouncements: RelatedAnnouncement[];
};

export type NoticeTab = "all" | "open" | "recent" | "reference";
export type NoticeSort = "default" | "deadline" | "latest";
export type TierFilter = "全部" | "985" | "211" | "仅211非985" | "双一流";

export type NoticeQuery = {
  keyword?: string;
  phases?: string[];
  statuses?: string[];
  tier?: TierFilter | string;
  cities?: string[];
  cultivation?: string[];
  announcementYear?: string;
  admissionYear?: string;
  includeEnded?: boolean;
  tab?: NoticeTab;
  sort?: NoticeSort;
};

export type UserProgress =
  | "准备中"
  | "已提交"
  | "待考核"
  | "已考核"
  | "已结束"
  | "已放弃";

export type UserResult =
  | "未出结果"
  | "入营"
  | "优秀营员"
  | "通过"
  | "候补"
  | "拟录取"
  | "未通过"
  | "其他";

export type ApplicationItem = {
  id: string;
  noticeId: string;
  batchId: string;
  progress: UserProgress;
  result: UserResult;
  note: string;
  remindEnabled: boolean;
  createdAt: string;
  updatedAt: string;
};

export type SavedItem = {
  noticeId: string;
  batchId: string;
  createdAt: string;
};

export type InboxMessageKind = "临期提醒" | "已变更" | "时间待核实" | "已撤销";

export type InboxMessage = {
  eventKey: string;
  noticeId: string;
  batchId: string;
  kind: InboxMessageKind;
  title: string;
  body: string;
  oldValue?: string;
  newValue?: string;
  sourceUrl: string;
  createdAt: string;
  readAt: string | null;
};

export type NotificationPreference = {
  emailEnabled: boolean;
  daysBefore: number[];
  timezone: "Asia/Shanghai";
};

export type BugReport = {
  id: string;
  noticeId: string;
  batchId?: string;
  reason: string;
  detail: string;
  createdAt: string;
};

export type InstitutionCoverageStatus = "待核定" | "待核实" | "部分核验" | "已核验";

export type CampusNote = {
  name: string;
  city: string;
  note: string;
};

export type InstitutionAuditStatus = "discovered" | "partial" | "manual_review";

export type Institution = {
  id: string;
  canonicalName: string;
  currentDisplayName?: string;
  aliases: string[];
  province: string;
  city: string;
  moe211: boolean;
  moe985: boolean;
  doubleFirstClass?: boolean;
  tuimianEligible?: boolean;
  tuimianReceiverOnly?: boolean;
  added2025?: boolean;
  expansionGroup?: string;
  needsMultiCampusCheck: boolean;
  campusNotes?: CampusNote[];
  renameNote?: string;
  coverageStatus: InstitutionCoverageStatus;
  unitCount: number | null;
  candidateCollegeCount?: number;
  tuimianCount?: number;
  sourceCount: number | null;
  verifiedSourceCount: number;
  auditStatus?: InstitutionAuditStatus;
  dataSourceMode?: string;
  rootDomain?: string | null;
  auditErrors?: string[];
  lastCheckedAt: string | null;
  officialPortalUrl?: string;
};

export type CoverageStats = {
  total211: number;
  total985: number;
  only211: number;
  totalExpandedNon211?: number;
  totalDoubleFirstClass?: number;
  totalAdded2025?: number;
  totalCatalog?: number;
  multiCampusFlagged?: number;
  renameFlagged?: number;
  totalCampuses?: number;
  totalUnits?: number;
  totalCandidateColleges?: number;
  totalSources?: number;
  totalTuimianColumns?: number;
  institutionsWithGe1Unit?: number;
  institutionsWithGe8Units?: number;
  institutionsWithTuimian?: number;
  institutionsWithoutTuimian?: number;
  institutionsSearchIndexOnly?: number;
  institutionsWithDirectColleges?: number;
  institutionsNeedingManualReview?: number;
  httpsUrlCount?: number;
  httpUrlCount?: number;
  enabledSourceCount?: number;
  mappedUnitCount: number | null;
  verifiedSourceCount: number;
  requiredSourceCount: number | null;
  pendingReviewCount: number | null;
  coverageDenominatorPending: boolean;
};

export type CoverageSourceItem = {
  id: string;
  url: string;
  sourceKind: string;
  scopeNote: string | null;
  checkPolicy: string;
  enabled: boolean;
};

export type CoverageUnitItem = {
  id: string;
  name: string;
  code: string | null;
  unitType: string;
  campusName: string;
  coverageStatus: string;
  assertionType: string;
  admissionYear: string;
  evidenceNote: string | null;
  sources: CoverageSourceItem[];
};

export type CoverageDetailResponse = {
  institution: Institution;
  tuimianColumns: CoverageSourceItem[];
  schoolPortals: CoverageUnitItem[];
  colleges: CoverageUnitItem[];
  filteredCollegeCount: number;
};
