using System.Windows;
using System.Windows.Media;
using WorkAssistant.Core;

namespace WorkAssistant.App.ViewModels;

public static class PlanUiPalette
{
    public static readonly Brush Low = Frozen(47, 143, 157);
    public static readonly Brush LowSoft = Frozen(230, 243, 245);
    public static readonly Brush Medium = Frozen(184, 132, 37);
    public static readonly Brush MediumSoft = Frozen(251, 241, 221);
    public static readonly Brush High = Frozen(212, 106, 50);
    public static readonly Brush HighSoft = Frozen(252, 236, 226);
    public static readonly Brush Critical = Frozen(200, 73, 85);
    public static readonly Brush CriticalSoft = Frozen(251, 232, 234);
    public static readonly Brush Completed = Frozen(27, 119, 108);
    public static readonly Brush CompletedSoft = Frozen(229, 242, 238);
    public static readonly Brush Neutral = Frozen(94, 116, 109);
    public static readonly Brush NeutralSoft = Frozen(237, 243, 240);
    public static readonly Brush InProgress = Frozen(44, 119, 155);
    public static readonly Brush InProgressSoft = Frozen(230, 242, 249);
    public static readonly Brush Cancelled = Frozen(128, 119, 119);
    public static readonly Brush CancelledSoft = Frozen(242, 237, 237);

    public static (Brush Strong, Brush Soft) Urgency(PlanUrgency urgency) => urgency switch
    {
        PlanUrgency.Low => (Low, LowSoft),
        PlanUrgency.Medium => (Medium, MediumSoft),
        PlanUrgency.High => (High, HighSoft),
        PlanUrgency.Critical => (Critical, CriticalSoft),
        _ => (Medium, MediumSoft),
    };

    public static (Brush Strong, Brush Soft) Status(WorkPlanStatus status) => status switch
    {
        WorkPlanStatus.Open => (Neutral, NeutralSoft),
        WorkPlanStatus.InProgress => (InProgress, InProgressSoft),
        WorkPlanStatus.Completed => (Completed, CompletedSoft),
        WorkPlanStatus.Cancelled => (Cancelled, CancelledSoft),
        _ => (Neutral, NeutralSoft),
    };

    private static SolidColorBrush Frozen(byte r, byte g, byte b)
    {
        var brush = new SolidColorBrush(Color.FromRgb(r, g, b));
        brush.Freeze();
        return brush;
    }
}

public sealed class PlanChipViewModel
{
    public PlanChipViewModel(WorkPlan plan)
    {
        Id = plan.Id;
        Title = plan.Title;
        IsCompleted = plan.Status == WorkPlanStatus.Completed;
        (UrgencyBrush, BackgroundBrush) = PlanUiPalette.Urgency(plan.Urgency);
        ForegroundBrush = UrgencyBrush;
    }

    public Guid Id { get; }
    public string Title { get; }
    public bool IsCompleted { get; }
    public Brush UrgencyBrush { get; }
    public Brush BackgroundBrush { get; }
    public Brush ForegroundBrush { get; }
}

public sealed class CalendarDayViewModel
{
    public CalendarDayViewModel(
        DateOnly date,
        bool isCurrentMonth,
        bool isToday,
        bool isSelected,
        IReadOnlyList<PlanChipViewModel> chips,
        int totalPlans)
    {
        Date = date;
        DayText = date.Day.ToString();
        IsCurrentMonth = isCurrentMonth;
        IsToday = isToday;
        IsSelected = isSelected;
        Chips = chips;
        MoreVisibility = totalPlans > chips.Count ? Visibility.Visible : Visibility.Collapsed;
        MoreText = $"+ {totalPlans - chips.Count} 项";
        AutomationName = $"{date.Month}月{date.Day}日，{totalPlans} 项计划";
    }

    public DateOnly Date { get; }
    public string DayText { get; }
    public bool IsCurrentMonth { get; }
    public bool IsToday { get; }
    public bool IsSelected { get; }
    public IReadOnlyList<PlanChipViewModel> Chips { get; }
    public Visibility MoreVisibility { get; }
    public string MoreText { get; }
    public string AutomationName { get; }
}

public sealed class PlanCardViewModel
{
    public PlanCardViewModel(WorkPlan plan, DateTimeOffset nowUtc, TimeZoneInfo timeZone)
    {
        Id = plan.Id;
        Title = plan.Title;
        UrgencyText = PlanMetadata.UrgencyLabel(plan.Urgency);
        (UrgencyBrush, UrgencySoftBrush) = PlanUiPalette.Urgency(plan.Urgency);
        StatusText = PlanMetadata.StatusLabel(plan.Status);
        (StatusBrush, StatusSoftBrush) = PlanUiPalette.Status(plan.Status);
        IsCompleted = plan.Status == WorkPlanStatus.Completed;
        PrimaryActionText = IsCompleted ? "恢复待办" : "标记完成";

        var startLocal = TimeZoneInfo.ConvertTime(plan.StartAt, timeZone);
        var deadlineLocal = TimeZoneInfo.ConvertTime(plan.DeadlineAt, timeZone);
        StartText = $"开始 {startLocal:M月d日 HH:mm}";
        DeadlineText = $"截止 {deadlineLocal:M月d日 HH:mm}";
        IsOverdue = !IsCompleted && plan.Status != WorkPlanStatus.Cancelled && plan.DeadlineAt < nowUtc;

        Objective = plan.Objective;
        ObjectiveVisibility = string.IsNullOrWhiteSpace(plan.Objective) ? Visibility.Collapsed : Visibility.Visible;
        Deliverable = plan.Deliverable;
        DeliverableVisibility = string.IsNullOrWhiteSpace(plan.Deliverable) ? Visibility.Collapsed : Visibility.Visible;
    }

    public Guid Id { get; }
    public string Title { get; }
    public string UrgencyText { get; }
    public Brush UrgencyBrush { get; }
    public Brush UrgencySoftBrush { get; }
    public string StatusText { get; }
    public Brush StatusBrush { get; }
    public Brush StatusSoftBrush { get; }
    public bool IsCompleted { get; }
    public string PrimaryActionText { get; }
    public string StartText { get; }
    public string DeadlineText { get; }
    public bool IsOverdue { get; }
    public Visibility OverdueVisibility => IsOverdue ? Visibility.Visible : Visibility.Collapsed;
    public string Objective { get; }
    public Visibility ObjectiveVisibility { get; }
    public string Deliverable { get; }
    public Visibility DeliverableVisibility { get; }
}
