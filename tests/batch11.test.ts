import assert from "node:assert/strict";
import test from "node:test";
import { generateApplicationsCsv } from "../lib/csv-export";
import { generateIcsCalendar } from "../lib/ics-export";
import { sanitizeMentorRecord } from "../lib/mentor-contacts-store";
import { type FollowedCollegeItem, sanitizeFollowedList } from "../lib/validation";

test("B11-1: sanitizeMentorRecord validates URL and requires id/applicationId/name", () => {
  assert.equal(sanitizeMentorRecord({ id: "", applicationId: "a", name: "张" }), null);
  const ok = sanitizeMentorRecord({
    id: "m1",
    applicationId: "062-cs",
    name: "张教授",
    researchArea: "AI",
    homepageUrl: "javascript:alert(1)", // 必须拒绝非法协议
    replyStatus: "已回复",
    contactedAt: "2026-12-20",
    nextFollowUpDate: "2027-01-05",
    note: "PRIVATE_MENTOR_MARKER",
  });
  assert.ok(ok);
  assert.equal(ok.homepageUrl, "");
  assert.equal(ok.replyStatus, "已回复");
});

test("B11-2: Mentor private data never leaks into sanitizeFollowedList, default ICS, or default CSV", () => {
  const polluted = {
    id: "062-cs",
    institutionId: "062",
    schoolName: "浙江大学",
    moe985: true,
    campusName: "校本部",
    unitName: "计算机学院",
    unitType: "college",
    isTuimianColumn: false,
    url: "https://yjsy.zju.edu.cn/zs",
    note: "公开备注",
    personalDeadline: "2026-12-30",
    lastCheckedDate: null,
    savedAt: "2026-12-29T00:00:00Z",
    mentorContacts: [{ name: "SECRET_PROF_ZZZ", note: "CONFIDENTIAL_XYZ" }],
  };

  const sanitized = sanitizeFollowedList([polluted]);
  assert.equal(JSON.stringify(sanitized).includes("SECRET_PROF_ZZZ"), false);
  assert.equal(JSON.stringify(sanitized).includes("mentorContacts"), false);

  const ics = generateIcsCalendar([polluted as unknown as FollowedCollegeItem], "2026-12-29");
  assert.equal(ics.content.includes("SECRET_PROF_ZZZ"), false);
  assert.equal(ics.content.includes("CONFIDENTIAL_XYZ"), false);

  const csv = generateApplicationsCsv([polluted as unknown as FollowedCollegeItem]);
  assert.equal(csv.includes("SECRET_PROF_ZZZ"), false);
  assert.equal(csv.includes("CONFIDENTIAL_XYZ"), false);
});
