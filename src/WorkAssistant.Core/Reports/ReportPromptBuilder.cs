using System.Text;

namespace WorkAssistant.Core;

/// <summary>Builds the prompt sent to an external Agent from a local data snapshot.</summary>
public static class ReportPromptBuilder
{
    public static string Build(
        ReportPeriod period,
        TimeSpan worked,
        IReadOnlyCollection<WorkPlan> plans,
        TimeZoneInfo timeZone,
        ReportFormatSettings format,
        DateTimeOffset generatedAtUtc)
    {
        ArgumentNullException.ThrowIfNull(timeZone);
        ArgumentNullException.ThrowIfNull(format);

        var completed = plans
            .Where(p => p.Status == WorkPlanStatus.Completed &&
                        p.CompletedAt is { } completedAt &&
                        completedAt >= period.StartUtc &&
                        completedAt < period.EndUtc)
            .OrderBy(p => p.CompletedAt)
            .ToList();

        var active = plans
            .Where(p => p.Status is WorkPlanStatus.Open or WorkPlanStatus.InProgress &&
                        p.StartAt < period.EndUtc)
            .OrderBy(p => p.DeadlineAt)
            .ToList();

        var cancelled = plans.Count(p => p.Status == WorkPlanStatus.Cancelled &&
                                         p.UpdatedAt >= period.StartUtc &&
                                         p.UpdatedAt < period.EndUtc);

        var localGenerated = TimeZoneInfo.ConvertTime(generatedAtUtc, timeZone);
        var builder = new StringBuilder(4096);
        builder.AppendLine("# 工作助手 · 日程总结请求");
        builder.AppendLine();
        builder.AppendLine("请作为严谨的工作复盘助手，仅根据下面的本地数据生成中文总结。");
        builder.AppendLine("不得编造不存在的任务、进度、工时或交付结果；数据缺失时如实说明。");
        builder.AppendLine();
        builder.AppendLine("## 用户配置的报告格式（必须遵循）");
        builder.AppendLine(format.GetInstruction());
        builder.AppendLine();
        builder.AppendLine("## 本期数据");
        builder.AppendLine($"- 报告类型：{PlanMetadata.ReportLabel(period.Type)}");
        builder.AppendLine($"- 周期：{period.Label}（{period.RangeLabel}）");
        builder.AppendLine($"- 周期本地时间：{FormatLocal(period.StartUtc, timeZone)} 至 {FormatLocal(period.EndUtc.AddTicks(-1), timeZone)}");
        builder.AppendLine($"- 数据快照时间：{localGenerated:yyyy-MM-dd HH:mm}");
        builder.AppendLine($"- 本期计时（工作时段 06:00–次日 02:00 内的累计运行时长）：{DurationFormatter.Long(worked)}");
        builder.AppendLine($"- 本周期内已完成任务数：{completed.Count}");
        builder.AppendLine($"- 截至快照的待办/进行中任务数（开始时间早于本期结束）：{active.Count}");
        builder.AppendLine($"- 本周期内标记为已取消的任务数：{cancelled}");
        builder.AppendLine();

        builder.AppendLine("## 已完成任务（状态=已完成，且完成时间在本周期内）");
        if (completed.Count == 0)
        {
            builder.AppendLine("- 无");
        }
        else
        {
            foreach (var plan in completed)
                AppendPlan(builder, plan, timeZone, isCompleted: true);
        }
        builder.AppendLine();

        builder.AppendLine("## 待办与进行中任务（截至数据快照；包含已逾期任务和计划在本期内开始的任务）");
        if (active.Count == 0)
        {
            builder.AppendLine("- 无");
        }
        else
        {
            foreach (var plan in active)
                AppendPlan(builder, plan, timeZone, isCompleted: false);
        }
        builder.AppendLine();

        builder.AppendLine("## 输出要求");
        builder.AppendLine("- 只输出最终报告正文，使用简体中文 Markdown。不要输出思考过程、工具调用、文件路径或客套话。");
        builder.AppendLine("- 不得修改任何文件，不要调用网络工具，不要索取或输出任何密钥、令牌或账号凭据。");
        builder.AppendLine("- “已完成任务”只能来自上文本周期内已完成清单；没有则明确说明本期没有已完成任务。");
        builder.AppendLine("- 可以基于工时和任务状态给出建议，但必须把事实与建议区分开。");
        return builder.ToString();
    }

    private static void AppendPlan(StringBuilder builder, WorkPlan plan, TimeZoneInfo timeZone, bool isCompleted)
    {
        builder.AppendLine($"### {plan.Title}");
        builder.AppendLine($"- 紧急程度：{PlanMetadata.UrgencyLabel(plan.Urgency)}");
        builder.AppendLine($"- 状态：{PlanMetadata.StatusLabel(plan.Status)}");
        builder.AppendLine($"- 开始时间：{FormatLocal(plan.StartAt, timeZone)}");
        builder.AppendLine($"- 截止时间：{FormatLocal(plan.DeadlineAt, timeZone)}");
        if (isCompleted && plan.CompletedAt is { } completedAt)
            builder.AppendLine($"- 完成时间：{FormatLocal(completedAt, timeZone)}");
        builder.AppendLine($"- 工作目标：{ValueOr(plan.Objective, "未填写")}");
        builder.AppendLine($"- 交付结果：{ValueOr(plan.Deliverable, "未填写")}");
        builder.AppendLine();
    }

    private static string FormatLocal(DateTimeOffset utc, TimeZoneInfo timeZone) =>
        TimeZoneInfo.ConvertTime(utc, timeZone).ToString("yyyy-MM-dd HH:mm");

    private static string ValueOr(string value, string fallback) =>
        string.IsNullOrWhiteSpace(value) ? fallback : value.Trim().ReplaceLineEndings(" ");
}
