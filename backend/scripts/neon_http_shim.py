"""本地与 CI 专用 Neon HTTP SQL 协议适配器（仅监听 127.0.0.1，严禁用于生产）。

用途：
  让 Next.js 生产路由中使用的 `@neondatabase/serverless` HTTP 客户端
  通过 `NEON_LOCAL_HTTP_ENDPOINT=http://127.0.0.1:<port>/sql`
  直接对真实隔离 PostgreSQL 实例执行完全相同的 SQL / CTE / 事务。

用法：
  python -m scripts.neon_http_shim --port 55433 --dsn postgresql://...
"""

from __future__ import annotations

import argparse
import json
import os
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import psycopg

_PARAM_RE = re.compile(r"\$(\d+)")


def _convert_dollars_to_psycopg(query: str, params: list[Any]) -> tuple[str, list[Any]]:
    """将 Postgres $1, $2... 占位符转为 psycopg %s 占位符（保持参数顺序与复用）。"""
    ordered: list[Any] = []

    def _repl(match: re.Match[str]) -> str:
        idx = int(match.group(1)) - 1
        ordered.append(params[idx] if 0 <= idx < len(params) else None)
        return "%s"

    # 跳过单引号字符串字面量，避免误替换字面量内的 $1
    out: list[str] = []
    i = 0
    in_quote = False
    n = len(query)
    while i < n:
        ch = query[i]
        if ch == "'":
            in_quote = not in_quote
            out.append(ch)
            i += 1
            continue
        if not in_quote and ch == "$":
            m = _PARAM_RE.match(query, i)
            if m:
                out.append(_repl(m))
                i = m.end()
                continue
        out.append(ch)
        i += 1
    return "".join(out), ordered


def _format_cell(value: Any, oid: int) -> Any:
    if value is None:
        return None
    if isinstance(value, bool):
        return "t" if value else "f"
    if isinstance(value, (dict, list)):
        if oid == 1009:  # text[]
            return "{" + ",".join('"' + str(x).replace('"', '\\"') + '"' for x in value) + "}"
        return json.dumps(value, ensure_ascii=False)
    return str(value)


def _exec_one(conn: psycopg.Connection[Any], query: str, params: list[Any]) -> dict[str, Any]:
    pg_sql, ordered = _convert_dollars_to_psycopg(query, params)
    # 数组参数直接以 list 传入 psycopg
    with conn.cursor() as cur:
        cur.execute(pg_sql, ordered if ordered else None)
        if cur.description is None:
            return {
                "command": (cur.statusmessage or "").split(" ")[0],
                "rowCount": cur.rowcount if cur.rowcount >= 0 else 0,
                "fields": [],
                "rows": [],
            }
        fields = [
            {"name": col.name, "dataTypeID": col.type_code or 25}
            for col in cur.description
        ]
        raw_rows = cur.fetchall()
        rows = [
            [
                _format_cell(val, col.type_code or 25)
                for val, col in zip(row, cur.description, strict=True)
            ]
            for row in raw_rows
        ]
        return {
            "command": (cur.statusmessage or "SELECT").split(" ")[0],
            "rowCount": len(rows),
            "fields": fields,
            "rows": rows,
        }


def make_handler(default_dsn: str):
    class NeonShimHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def _send_json(self, status: int, body: dict[str, Any]) -> None:
            raw = json.dumps(body, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_POST(self) -> None:  # noqa: N802
            length = int(self.headers.get("Content-Length") or "0")
            raw_body = self.rfile.read(length).decode("utf-8")
            try:
                payload = json.loads(raw_body)
            except Exception as exc:
                self._send_json(400, {"message": f"invalid json: {exc}", "code": "22P02"})
                return

            dsn = (
                default_dsn
                or self.headers.get("Neon-Connection-String")
                or os.getenv("DATABASE_URL", "")
            ).strip()
            if dsn.startswith("postgresql+psycopg://"):
                dsn = "postgresql://" + dsn[len("postgresql+psycopg://") :]
            try:
                with psycopg.connect(dsn, autocommit=False) as conn:
                    if isinstance(payload.get("queries"), list):
                        results = []
                        for item in payload["queries"]:
                            results.append(
                                _exec_one(
                                    conn,
                                    str(item.get("query", "")),
                                    list(item.get("params") or []),
                                )
                            )
                        conn.commit()
                        self._send_json(200, {"results": results})
                    else:
                        result = _exec_one(
                            conn,
                            str(payload.get("query", "")),
                            list(payload.get("params") or []),
                        )
                        conn.commit()
                        self._send_json(200, result)
            except psycopg.Error as exc:
                self._send_json(
                    400,
                    {
                        "message": str(exc).strip(),
                        "code": exc.sqlstate or "XX000",
                    },
                )
            except Exception as exc:
                self._send_json(500, {"message": str(exc), "code": "XX000"})

    return NeonShimHandler


class _HighBacklogThreadingHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    request_queue_size = 128


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=55433)
    parser.add_argument("--dsn", default="")
    args = parser.parse_args()
    dsn = args.dsn or os.getenv("DATABASE_URL", "")
    server = _HighBacklogThreadingHTTPServer((args.host, args.port), make_handler(dsn))
    print(f"NEON_HTTP_SHIM_READY=http://{args.host}:{args.port}/sql", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
