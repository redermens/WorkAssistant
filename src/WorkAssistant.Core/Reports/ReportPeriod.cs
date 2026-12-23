using System.Globalization;

namespace WorkAssistant.Core;

public enum ReportPeriodType
{
    Week,
    Month,
    Quarter,
}

/// <summary>A local calendar period and its exact UTC boundaries.</summary>
public sealed record ReportPeriod(
    ReportPeriodType Type,
    DateOnly StartDate,
    DateOnly EndDateExclusive,
    DateTimeOffset StartUtc,
    DateTimeOffset EndUtc,
    string Label,
    string RangeLabel)
{
    public string Key => $"{Type.ToString().ToLowerInvariant()}:{StartDate:yyyy-MM-dd}";

    public DateOnly LastDate => EndDateExclusive.AddDays(-1);
}

public static class ReportPeriodFactory
{
    public static ReportPeriod Create(ReportPeriodType type, DateOnly anchor, TimeZoneInfo timeZone)
    {
        DateOnly start;
        DateOnly endExclusive;

        switch (type)
        {
            case ReportPeriodType.Week:
            {
                var daysSinceMonday = ((int)anchor.DayOfWeek + 6) % 7;
                start = anchor.AddDays(-daysSinceMonday);
                endExclusive = start.AddDays(7);
                break;
            }
            case ReportPeriodType.Month:
            {
                start = new DateOnly(anchor.Year, anchor.Month, 1);
                endExclusive = start.AddMonths(1);
                break;
            }
            case ReportPeriodType.Quarter:
            {
                var quarterStartMonth = ((anchor.Month - 1) / 3) * 3 + 1;
                start = new DateOnly(anchor.Year, quarterStartMonth, 1);
                endExclusive = start.AddMonths(3);
                break;
            }
            default:
                throw new ArgumentOutOfRangeException(nameof(type), type, null);
        }

        var last = endExclusive.AddDays(-1);
        var calendar = new WorkdayCalendar(timeZone);
        var startUtc = calendar.ToUtc(start.ToDateTime(TimeOnly.MinValue, DateTimeKind.Unspecified));
        var endUtc = calendar.ToUtc(endExclusive.ToDateTime(TimeOnly.MinValue, DateTimeKind.Unspecified));
        var label = type switch
        {
            ReportPeriodType.Week => WeekLabel(start),
            ReportPeriodType.Month => $"{start.Year} 年 {start.Month} 月",
            ReportPeriodType.Quarter => $"{start.Year} 年第 {((start.Month - 1) / 3) + 1} 季度",
            _ => string.Empty,
        };

        var range = start.Year == last.Year
            ? $"{start:yyyy年M月d日} – {last:M月d日}"
            : $"{start:yyyy年M月d日} – {last:yyyy年M月d日}";

        return new ReportPeriod(type, start, endExclusive, startUtc, endUtc, label, range);
    }

    public static ReportPeriod Current(ReportPeriodType type, DateTimeOffset nowUtc, TimeZoneInfo timeZone)
    {
        var local = TimeZoneInfo.ConvertTime(nowUtc, timeZone);
        return Create(type, DateOnly.FromDateTime(local.DateTime), timeZone);
    }

    public static ReportPeriod Shift(ReportPeriod period, int delta, TimeZoneInfo timeZone)
    {
        var anchor = period.Type switch
        {
            ReportPeriodType.Week => period.StartDate.AddDays(7 * delta),
            ReportPeriodType.Month => period.StartDate.AddMonths(delta),
            ReportPeriodType.Quarter => period.StartDate.AddMonths(3 * delta),
            _ => period.StartDate,
        };
        return Create(period.Type, anchor, timeZone);
    }

    private static string WeekLabel(DateOnly weekStart)
    {
        // ISO week numbering: the Thursday determines the ISO year.
        var thursday = weekStart.AddDays(3).ToDateTime(TimeOnly.MinValue, DateTimeKind.Unspecified);
        var isoYear = ISOWeek.GetYear(thursday);
        var isoWeek = ISOWeek.GetWeekOfYear(thursday);
        return $"{isoYear} 年第 {isoWeek} 周";
    }
}

public sealed class ReportRecord
{
    public string Id { get; set; } = string.Empty;
    public ReportPeriodType PeriodType { get; set; }
    public DateOnly PeriodStartDate { get; set; }
    public DateOnly PeriodEndDateExclusive { get; set; }
    public string PeriodLabel { get; set; } = string.Empty;
    public string PeriodRangeLabel { get; set; } = string.Empty;
    public DateTimeOffset PeriodStartUtc { get; set; }
    public DateTimeOffset PeriodEndUtc { get; set; }
    public string Content { get; set; } = string.Empty;
    public string AgentId { get; set; } = string.Empty;
    public string AgentName { get; set; } = string.Empty;
    public string FormatName { get; set; } = string.Empty;
    public string FormatPreset { get; set; } = string.Empty;
    public DateTimeOffset GeneratedAt { get; set; }
    public long WorkedSeconds { get; set; }
}

public sealed class ReportDocument
{
    public const int CurrentSchemaVersion = 1;

    public int SchemaVersion { get; set; } = CurrentSchemaVersion;
    public List<ReportRecord> Reports { get; set; } = new();
}

public sealed class ReportStore : JsonFileStore
{
    public ReportStore(string filePath) : base(filePath)
    {
    }

    public string? LastLoadError { get; private set; }

    public ReportDocument Load()
    {
        var document = LoadOr(
            () => new ReportDocument(),
            static d =>
            {
                d.Reports ??= new List<ReportRecord>();
                d.Reports.RemoveAll(r => r is null || string.IsNullOrWhiteSpace(r.Id));
                d.SchemaVersion = ReportDocument.CurrentSchemaVersion;
            },
            out var error);
        LastLoadError = error;
        return document;
    }

    public void Save(ReportDocument document) => SaveAtomic(document);
}

