import type { FollowedCollegeItem } from "./validation";
import { buildCalendarEvents, parseTimeRangeMinutes } from "./workbench";

const EVENT_KIND_CN: Record<string, string> = {
  deadline: "报名截止（自填）",
  material_deadline: "材料截止（自填）",
  exam: "笔试考核",
  interview: "面试考核",
};

function escapeIcsText(raw: string): string {
  return raw
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\n|\r/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

function foldIcsLine(line: string): string {
  // RFC 5545 line folding around 70 chars (safe for multi-byte UTF-8 under 75 octets)
  const out: string[] = [];
  let current = "";
  let bytes = 0;
  for (const ch of line) {
    const chBytes = new TextEncoder().encode(ch).length;
    if (bytes + chBytes > 72 && current.length > 0) {
      out.push(current);
      current = ` ${ch}`;
      bytes = 1 + chBytes;
    } else {
      current += ch;
      bytes += chBytes;
    }
  }
  if (current) out.push(current);
  return out.join("\r\n");
}

function nextDateCompact(dateKey: string): string {
  const dt = new Date(`${dateKey}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + 1);
  return dt.toISOString().slice(0, 10).replace(/-/g, "");
}

function compactDate(dateKey: string): string {
  return dateKey.replace(/-/g, "");
}

function minutesToHHMMSS(totalMin: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, totalMin));
  const h = String(Math.floor(clamped / 60)).padStart(2, "0");
  const m = String(clamped % 60).padStart(2, "0");
  return `${h}${m}00`;
}

function formatUtcStamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

/**
 * 导出标准 RFC 5545 静态 iCalendar (.ics) 文件（Asia/Shanghai 时区）。
 * 注：静态文件导入系统日历后不会随网站修改自动同步，更新日期后需重新导出导入。
 */
export function generateIcsCalendar(
  items: FollowedCollegeItem[],
  todayKey: string,
  options?: {
    hideEnded?: boolean;
    reminderDaysBefore?: number[];
    now?: Date;
  },
): { content: string; eventCount: number } {
  const events = buildCalendarEvents(items, todayKey, {
    hideEnded: options?.hideEnded ?? false,
  });
  const reminderDays = options?.reminderDaysBefore ?? [1, 3];
  const dtStamp = formatUtcStamp(options?.now ?? new Date());
  const itemMap = new Map(items.map((i) => [i.id, i]));

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//BaoyanInfo//Application Workbench//ZH",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:保研个人申请日程（静态导出）",
    "X-WR-TIMEZONE:Asia/Shanghai",
    "BEGIN:VTIMEZONE",
    "TZID:Asia/Shanghai",
    "BEGIN:STANDARD",
    "DTSTART:19700101T000000",
    "TZOFFSETFROM:+0800",
    "TZOFFSETTO:+0800",
    "TZNAME:CST",
    "END:STANDARD",
    "END:VTIMEZONE",
  ];

  for (const ev of events) {
    const item = itemMap.get(ev.itemId);
    const kindLabel = EVENT_KIND_CN[ev.kind] ?? ev.kind;
    const summary = `[${kindLabel}] ${ev.schoolName}·${ev.unitName}${ev.batchLabel ? `（${ev.batchLabel}）` : ""}`;
    const descParts = [
      `类型：${kindLabel}`,
      item?.appStatus ? `状态：${item.appStatus}` : "",
      item?.tierTag ? `梯队：${item.tierTag}` : "",
      item?.note ? `备注：${item.note}` : "",
      `官方入口：${ev.url}`,
      "提示：本文件为保研信息网静态导出，网站后续改期不会自动同步。",
    ].filter(Boolean);

    const safeUid = `baoyan-${ev.itemId.replace(/[^a-zA-Z0-9_-]/g, "")}-${ev.kind}@baoyan-info.vercel.app`;

    lines.push("BEGIN:VEVENT");
    lines.push(foldIcsLine(`UID:${safeUid}`));
    lines.push(`DTSTAMP:${dtStamp}`);

    const parsedTime = !ev.allDay ? parseTimeRangeMinutes(ev.timeRange) : null;
    if (parsedTime && ev.kind === "deadline") {
      // 截止具体时刻（如 17:00）：使用精确时刻节点（不默填 00:00 或 23:59）
      const ymd = compactDate(ev.date);
      const stamp = `${ymd}T${minutesToHHMMSS(parsedTime.startMin)}`;
      lines.push(`DTSTART;TZID=Asia/Shanghai:${stamp}`);
      lines.push(`DTEND;TZID=Asia/Shanghai:${stamp}`);
    } else if (parsedTime) {
      const ymd = compactDate(ev.date);
      lines.push(
        `DTSTART;TZID=Asia/Shanghai:${ymd}T${minutesToHHMMSS(parsedTime.startMin)}`,
      );
      lines.push(
        `DTEND;TZID=Asia/Shanghai:${ymd}T${minutesToHHMMSS(parsedTime.endMin)}`,
      );
    } else {
      lines.push(`DTSTART;VALUE=DATE:${compactDate(ev.date)}`);
      lines.push(`DTEND;VALUE=DATE:${nextDateCompact(ev.date)}`);
    }

    lines.push(foldIcsLine(`SUMMARY:${escapeIcsText(summary)}`));
    lines.push(foldIcsLine(`DESCRIPTION:${escapeIcsText(descParts.join("\n"))}`));
    lines.push(foldIcsLine(`URL:${ev.url}`));

    for (const d of reminderDays) {
      if (d <= 0) continue;
      lines.push("BEGIN:VALARM");
      lines.push("ACTION:DISPLAY");
      lines.push(foldIcsLine(`DESCRIPTION:${escapeIcsText(`提醒：${summary}`)}`));
      lines.push(`TRIGGER:-P${d}D`);
      lines.push("END:VALARM");
    }

    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");
  return { content: `${lines.join("\r\n")}\r\n`, eventCount: events.length };
}
