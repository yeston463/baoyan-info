from __future__ import annotations

import argparse
import json
import logging
import time
from datetime import UTC, datetime

from .config import get_settings
from .db import get_session_factory
from .worker import run_reminder_tick

logger = logging.getLogger("baoyan.scheduler")


def main() -> None:
    parser = argparse.ArgumentParser(description="保研信息网幂等提醒调度器")
    parser.add_argument("--once", action="store_true", help="仅执行一次调度 tick 后退出")
    parser.add_argument("--interval-seconds", type=int, default=60, help="常驻轮询间隔（秒）")
    args = parser.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    settings = get_settings()
    factory = get_session_factory()

    while True:
        with factory() as session:
            summary = run_reminder_tick(session, settings, now=datetime.now(UTC))
            logger.info(json.dumps({"event": "reminder_tick", **summary}, ensure_ascii=False))
        if args.once:
            break
        time.sleep(max(5, args.interval_seconds))


if __name__ == "__main__":
    main()
