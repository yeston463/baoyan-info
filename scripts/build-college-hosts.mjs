import fs from "node:fs";
import path from "node:path";

const SCHOOLS_DIR = path.join(process.cwd(), "public", "data", "schools");
const OUT_PATH = path.join(process.cwd(), "public", "data", "college-hosts.json");

const GENERIC_SUBDOMAINS = new Set([
  "www",
  "yz",
  "yzb",
  "yjs",
  "yjsy",
  "yjszs",
  "yanzhao",
  "gs",
  "grs",
  "gra",
  "grad",
  "graduate",
  "graschool",
  "gsao",
  "gszs",
  "pgs",
  "admission",
  "admissions",
  "zs",
  "zsb",
  "zsgz",
  "zhaosheng",
  "yjsc",
  "yzxc",
  "yzbm",
  "yzpt",
  "enroll",
  "portal",
  "mail",
  "oa",
  "lib",
  "jwc",
]);

const GENERIC_UNIT_NAMES = new Set([
  "校本部",
  "学部与院系",
  "研究生院",
  "研究生招生办公室",
  "研究生招生网",
  "推荐免试",
  "夏令营",
  "预推免",
  "招生工作",
  "其他",
]);

function extractHost(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return u.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function isSchoolWideHost(host, rootDomain) {
  if (!host) return true;
  if (rootDomain && host === rootDomain.toLowerCase().replace(/^www\./, "")) return true;
  const firstLabel = host.split(".")[0] ?? "";
  return GENERIC_SUBDOMAINS.has(firstLabel);
}

const files = fs
  .readdirSync(SCHOOLS_DIR)
  .filter((f) => /^\d{3}\.json$/.test(f))
  .sort();

const index = {};
let totalHosts = 0;
let totalNames = 0;

for (const file of files) {
  const iid = file.replace(".json", "");
  const raw = JSON.parse(fs.readFileSync(path.join(SCHOOLS_DIR, file), "utf8"));
  const data = raw.data;
  const rootDomain = data?.institution?.rootDomain ?? "";
  const schoolCanonical = String(data?.institution?.canonicalName ?? "").trim();
  const schoolDisplay = String(data?.institution?.currentDisplayName ?? "").trim();
  const colleges = Array.isArray(data?.colleges) ? data.colleges : [];

  const hostBuckets = new Map();
  const seenNames = new Map();

  for (const col of colleges) {
    const name = String(col.name ?? "").trim();
    const id = String(col.id ?? "").trim();
    if (!id || !name || name.length < 3 || GENERIC_UNIT_NAMES.has(name)) continue;
    // 排除校名本身（防止“上海音乐学院”被当成二级学院）
    if (name === schoolCanonical || (schoolDisplay && name === schoolDisplay)) continue;
    if (/^\d+$/.test(name) || /公示|名单|通知|办法|夏令营|推荐免试/.test(name)) continue;

    // 记录二级学院/部/所名称（同名只保留一个，避免模糊歧义）
    if (seenNames.has(name)) {
      seenNames.set(name, null);
    } else if (name.length >= 4 && /(学院|学部|研究院|研究所|系|医学院|附属.*医院|书院)$/.test(name)) {
      seenNames.set(name, id);
    }

    for (const s of col.sources ?? []) {
      const host = extractHost(String(s.url ?? ""));
      if (!host || isSchoolWideHost(host, rootDomain)) continue;
      if (!hostBuckets.has(host)) hostBuckets.set(host, new Map());
      hostBuckets.get(host).set(id, name);
    }
  }

  // 只保留唯一对应一个学院的子域名，绝不误归属
  const hosts = {};
  for (const [host, unitMap] of hostBuckets.entries()) {
    if (unitMap.size === 1) {
      const [[unitId, unitName]] = Array.from(unitMap.entries());
      hosts[host] = [unitId, unitName];
      totalHosts += 1;
    }
  }

  const names = [];
  for (const [name, unitId] of seenNames.entries()) {
    if (unitId) {
      names.push([unitId, name]);
      totalNames += 1;
    }
  }
  names.sort((a, b) => b[1].length - a[1].length);

  if (Object.keys(hosts).length > 0 || names.length > 0) {
    index[iid] = { h: hosts, n: names };
  }
}

fs.writeFileSync(
  OUT_PATH,
  JSON.stringify({ generatedAt: new Date().toISOString(), data: index }),
  "utf8",
);
console.log(
  `DONE: schools=${Object.keys(index).length}, uniqueHosts=${totalHosts}, uniqueNames=${totalNames}`,
);
