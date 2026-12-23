namespace WorkAssistant.Core;

public enum PlanUrgency
{
    Low,
    Medium,
    High,
    Critical,
}

public enum WorkPlanStatus
{
    Open,
    InProgress,
    Completed,
    Cancelled,
}

public sealed class WorkPlan
{
    public Guid Id { get; set; } = Guid.NewGuid();

    public string Title { get; set; } = string.Empty;

    public DateTimeOffset StartAt { get; set; }

    public DateTimeOffset DeadlineAt { get; set; }

    public PlanUrgency Urgency { get; set; } = PlanUrgency.Medium;

    public string Objective { get; set; } = string.Empty;

    public string Deliverable { get; set; } = string.Empty;

    public WorkPlanStatus Status { get; set; } = WorkPlanStatus.Open;

    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;

    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;

    public DateTimeOffset? CompletedAt { get; set; }

    /// <summary>Reserved for fields added in later versions.</summary>
    public Dictionary<string, string> Extra { get; set; } = new();

    public WorkPlan Clone()
    {
        var copy = (WorkPlan)MemberwiseClone();
        copy.Extra = new Dictionary<string, string>(Extra);
        return copy;
    }

    public void Normalize()
    {
        Title = (Title ?? string.Empty).Trim();
        Objective = (Objective ?? string.Empty).Trim();
        Deliverable = (Deliverable ?? string.Empty).Trim();
        Extra ??= new Dictionary<string, string>();

        if (Id == Guid.Empty)
            Id = Guid.NewGuid();

        if (Status == WorkPlanStatus.Completed)
            CompletedAt ??= UpdatedAt;
        else
            CompletedAt = null;
    }
}

public static class PlanMetadata
{
    public static string UrgencyLabel(PlanUrgency urgency) => urgency switch
    {
        PlanUrgency.Low => "低",
        PlanUrgency.Medium => "中",
        PlanUrgency.High => "高",
        PlanUrgency.Critical => "紧急",
        _ => "中",
    };

    public static string StatusLabel(WorkPlanStatus status) => status switch
    {
        WorkPlanStatus.Open => "待办",
        WorkPlanStatus.InProgress => "进行中",
        WorkPlanStatus.Completed => "已完成",
        WorkPlanStatus.Cancelled => "已取消",
        _ => "待办",
    };

    public static string ReportLabel(ReportPeriodType type) => type switch
    {
        ReportPeriodType.Week => "周报",
        ReportPeriodType.Month => "月报",
        ReportPeriodType.Quarter => "季报",
        _ => "报告",
    };
}

public sealed class PlanDocument
{
    public const int CurrentSchemaVersion = 1;

    public int SchemaVersion { get; set; } = CurrentSchemaVersion;

    public List<WorkPlan> Plans { get; set; } = new();
}

public sealed class PlanStore : JsonFileStore
{
    public PlanStore(string filePath) : base(filePath)
    {
    }

    public string? LastLoadError { get; private set; }

    public PlanDocument Load()
    {
        var document = LoadOr(
            () => new PlanDocument(),
            static d =>
            {
                d.Plans ??= new List<WorkPlan>();
                foreach (var plan in d.Plans)
                    plan.Normalize();

                // Duplicate ids would make edit/complete ambiguous after a manual merge.
                var seen = new HashSet<Guid>();
                foreach (var plan in d.Plans)
                {
                    if (!seen.Add(plan.Id))
                        plan.Id = Guid.NewGuid();
                }
                d.SchemaVersion = PlanDocument.CurrentSchemaVersion;
            },
            out var error);
        LastLoadError = error;
        return document;
    }

    public void Save(PlanDocument document)
    {
        foreach (var plan in document.Plans)
            plan.Normalize();
        SaveAtomic(document);
    }
}
