"""合规 HTTP -> HTTPS 升级脚本（严格 verify=True，绝不绕过 TLS/WAF）。

只检查 public/data/directory-flat.json 中实际存在的 http:// 唯一主机，
仅当对应的 https:// 主机返回有效 TLS 证书且 HTTP 状态 < 400（非 403/412 拦截）时，
才将对应的 http:// 入口升级为 https://。
"""

from __future__ import annotations

import json
import ssl
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from urllib.parse import urlparse

import httpx

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DATA_DIR = REPO_ROOT / "public" / "data"
TIMEOUT = httpx.Timeout(3.5, connect=2.5)
MAX_WORKERS = 64
SSL_CTX = ssl.create_default_context()


def _probe_host(host: str) -> tuple[str, bool]:
    url = f"https://{host}/"
    try:
        with httpx.Client(
            timeout=TIMEOUT,
            follow_redirects=True,
            verify=SSL_CTX,
            headers={"User-Agent": "BaoyanInfoLinkAudit/0.1"},
        ) as c:
            r = c.head(url)
            if r.status_code == 405:
                with c.stream("GET", url) as rg:
                    return host, rg.status_code < 400 and rg.url.scheme == "https"
            return host, r.status_code < 400 and r.url.scheme == "https"
    except Exception:
        return host, False


def main() -> None:
    flat_path = DATA_DIR / "directory-flat.json"
    schools_dir = DATA_DIR / "schools"
    cov_path = DATA_DIR / "coverage-index.json"

    flat_obj = json.loads(flat_path.read_text(encoding="utf-8"))
    http_hosts: set[str] = set()
    for r in flat_obj["data"]:
        u = r.get("url") or ""
        if u.startswith("http://"):
            h = (urlparse(u).hostname or "").lower()
            if h:
                http_hosts.add(h)

    print(f"Unique http:// hosts to check: {len(http_hosts)}")
    upgradable: set[str] = set()
    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as pool:
        futs = [pool.submit(_probe_host, h) for h in sorted(http_hosts)]
        done = 0
        for fut in as_completed(futs):
            h, ok = fut.result()
            if ok:
                upgradable.add(h)
            done += 1
            if done % 250 == 0 or done == len(http_hosts):
                print(f"Progress {done}/{len(http_hosts)} (https_ok={len(upgradable)})")

    def maybe_upgrade(u: str | None) -> str | None:
        if not u or not u.startswith("http://"):
            return u
        h = (urlparse(u).hostname or "").lower()
        if h in upgraded_set:
            return "https://" + u[len("http://"):]
        return u

    upgraded_set = upgradable
    flat_changed = 0
    for r in flat_obj["data"]:
        new_u = maybe_upgrade(r.get("url"))
        if new_u != r.get("url"):
            r["url"] = new_u
            flat_changed += 1
    if flat_changed:
        flat_path.write_text(
            json.dumps(flat_obj, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )

    school_changed = 0
    for sp in sorted(schools_dir.glob("*.json")):
        d = json.loads(sp.read_text(encoding="utf-8"))
        blk = d["data"]
        dirty = False
        inst = blk.get("institution") or {}
        nu = maybe_upgrade(inst.get("officialPortalUrl"))
        if nu != inst.get("officialPortalUrl"):
            inst["officialPortalUrl"] = nu
            dirty = True
        for tm in blk.get("tuimianColumns") or []:
            nu = maybe_upgrade(tm.get("url"))
            if nu != tm.get("url"):
                tm["url"] = nu
                dirty = True
        for group_key in ("schoolPortals", "colleges"):
            for unit in blk.get(group_key) or []:
                for src in unit.get("sources") or []:
                    nu = maybe_upgrade(src.get("url"))
                    if nu != src.get("url"):
                        src["url"] = nu
                        dirty = True
        if dirty:
            sp.write_text(
                json.dumps(d, ensure_ascii=False, separators=(",", ":")),
                encoding="utf-8",
            )
            school_changed += 1

    cov = json.loads(cov_path.read_text(encoding="utf-8"))
    cov_changed = 0
    for inst in cov["data"]:
        nu = maybe_upgrade(inst.get("officialPortalUrl"))
        if nu != inst.get("officialPortalUrl"):
            inst["officialPortalUrl"] = nu
            cov_changed += 1
    if cov_changed:
        cov_path.write_text(
            json.dumps(cov, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )

    print(
        f"DONE: upgradable_hosts={len(upgradable)}/{len(http_hosts)}, "
        f"flat_changed={flat_changed}, schools_changed={school_changed}, cov_changed={cov_changed}"
    )


if __name__ == "__main__":
    main()
