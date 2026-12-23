"""Writes illustrative timer data for screenshots or UI development.

This is a developer utility. It writes only to the path passed with --output and
refuses to overwrite an existing file unless --force is supplied.
"""

from __future__ import annotations

import argparse
import json
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path


SEED = {
    "2026-12-17": [("08:40", "12:10"), ("14:05", "14:17")],
    "2026-12-18": [("09:00", "11:45"), ("13:15", "14:45")],
    "2026-12-19": [("10:00", "11:05")],
    "2026-12-21": [("08:55", "12:05"), ("13:40", "15:06")],
    "2026-12-22": [("09:10", "11:40"), ("13:00", "14:20"), ("15:00", "15:08")],
    "2026-12-23": [("08:45", "11:35"), ("13:15", "13:19")],
}

PLANS = [
    {
        "title": "整理本周会议纪要",
        "start": "2026-12-21T09:00", "deadline": "2026-12-21T12:00",
        "urgency": "Low", "status": "Completed", "completed": "2026-12-21T11:25",
        "objective": "汇总项目周会结论，明确各角色的后续行动项。",
        "deliverable": "会议纪要文档与行动项清单",
    },
    {
        "title": "完善计时数据导出",
        "start": "2026-12-22T10:00", "deadline": "2026-12-22T18:00",
        "urgency": "Medium", "status": "Completed", "completed": "2026-12-22T17:20",
        "objective": "把每日计时记录导出为可分析的表格，并核对跨日切分。",
        "deliverable": "导出原型与三条边界用例的核对结果",
    },
    {
        "title": "交付工作助手二期",
        "start": "2026-12-23T10:00", "deadline": "2026-12-24T18:00",
        "urgency": "High", "status": "Completed", "completed": "2026-12-23T17:40",
        "objective": "完成工作计划、日程总结与长时工作提醒，并接入 OpenCode/DSH。",
        "deliverable": "可运行的 v1.1 发布包与验证说明",
    },
    {
        "title": "发布前回归与验收",
        "start": "2026-12-24T09:30", "deadline": "2026-12-24T17:30",
        "urgency": "Critical", "status": "Open", "completed": None,
        "objective": "在干净环境验证跨日归属、报告生成、空状态与异常提示。",
        "deliverable": "验收清单与问题闭环记录",
    },
    {
        "title": "整理季度复盘素材",
        "start": "2026-12-25T14:00", "deadline": "2026-12-25T18:00",
        "urgency": "Medium", "status": "Open", "completed": None,
        "objective": "收集本季度完成的任务、交付结果和可复用经验。",
        "deliverable": "季度复盘提纲",
    },
]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--plans-output", type=Path)
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()

    if args.output.exists() and not args.force:
        raise SystemExit(f"Refusing to overwrite {args.output} without --force")

    tz = timezone(timedelta(hours=8))
    days = {}
    for day, spans in SEED.items():
        intervals = []
        for start_text, end_text in spans:
            start = datetime.fromisoformat(f"{day}T{start_text}:00").replace(tzinfo=tz).astimezone(timezone.utc)
            end = datetime.fromisoformat(f"{day}T{end_text}:00").replace(tzinfo=tz).astimezone(timezone.utc)
            intervals.append({"start": start.isoformat(), "end": end.isoformat()})
        days[day] = intervals

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(
        json.dumps({"schemaVersion": 1, "days": days}, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"Wrote illustrative data to {args.output}")

    if args.plans_output is not None:
        if args.plans_output.exists() and not args.force:
            raise SystemExit(f"Refusing to overwrite {args.plans_output} without --force")
        plans = []
        for item in PLANS:
            plan = {
                "id": str(uuid.uuid5(uuid.NAMESPACE_URL, "workassistant-preview:" + item["title"])),
                "title": item["title"],
                "startAt": datetime.fromisoformat(item["start"]).replace(tzinfo=tz).astimezone(timezone.utc).isoformat(),
                "deadlineAt": datetime.fromisoformat(item["deadline"]).replace(tzinfo=tz).astimezone(timezone.utc).isoformat(),
                "urgency": item["urgency"],
                "objective": item["objective"],
                "deliverable": item["deliverable"],
                "status": item["status"],
                "createdAt": datetime.fromisoformat(item["start"]).replace(tzinfo=tz).astimezone(timezone.utc).isoformat(),
                "updatedAt": datetime.fromisoformat(item["completed"] or item["start"]).replace(tzinfo=tz).astimezone(timezone.utc).isoformat(),
                "completedAt": (datetime.fromisoformat(item["completed"]).replace(tzinfo=tz).astimezone(timezone.utc).isoformat() if item["completed"] else None),
                "extra": {},
            }
            plans.append(plan)
        args.plans_output.parent.mkdir(parents=True, exist_ok=True)
        args.plans_output.write_text(
            json.dumps({"schemaVersion": 1, "plans": plans}, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
        print(f"Wrote illustrative plans to {args.plans_output}")


if __name__ == "__main__":
    main()
