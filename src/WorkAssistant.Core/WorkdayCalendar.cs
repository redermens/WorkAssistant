namespace WorkAssistant.Core;

public readonly record struct WorkdaySlice(
    DateOnly Workday,
    DateTimeOffset StartUtc,
    DateTimeOffset EndUtc);

/// <summary>
/// Defines a workday as 06:00 on the labelled date through 02:00 on the next
/// local date. The implementation converts local boundaries through the selected
/// time zone, so daylight-saving transitions are respected too.
/// </summary>
public sealed class WorkdayCalendar
{
    public const int StartHour = 6;
    public const int EndHour = 2;
    public static readonly TimeSpan WindowLength = TimeSpan.FromHours(20);

    public WorkdayCalendar(TimeZoneInfo timeZone)
    {
        TimeZone = timeZone ?? throw new ArgumentNullException(nameof(timeZone));
    }

    public TimeZoneInfo TimeZone { get; }

    public DateTimeOffset GetWindowStartUtc(DateOnly workday) =>
        ToUtc(workday.ToDateTime(new TimeOnly(StartHour, 0), DateTimeKind.Unspecified));

    public DateTimeOffset GetWindowEndUtc(DateOnly workday) =>
        ToUtc(workday.AddDays(1).ToDateTime(new TimeOnly(EndHour, 0), DateTimeKind.Unspecified));

    public DateTimeOffset ToLocal(DateTimeOffset utc) =>
        TimeZoneInfo.ConvertTime(utc, TimeZone);

    public TimeSpan GetWindowLength(DateOnly workday) =>
        GetWindowEndUtc(workday) - GetWindowStartUtc(workday);

    /// <summary>Returns the workday whose window contains the instant, or null
    /// during the daily gap from 02:00 to 06:00.</summary>
    public DateOnly? GetWorkdayContaining(DateTimeOffset utc)
    {
        var local = ToLocal(utc);
        var date = DateOnly.FromDateTime(local.DateTime);
        var time = local.TimeOfDay;

        if (time >= TimeSpan.FromHours(StartHour))
            return date;
        if (time < TimeSpan.FromHours(EndHour))
            return date.AddDays(-1);
        return null;
    }

    /// <summary>
    /// The workday to show in the dashboard. During the 02:00–06:00 break this
    /// remains the workday that just ended, so its final result stays visible.
    /// </summary>
    public DateOnly GetDisplayedWorkday(DateTimeOffset utc)
    {
        var local = ToLocal(utc);
        var date = DateOnly.FromDateTime(local.DateTime);
        return local.Hour < StartHour ? date.AddDays(-1) : date;
    }

    public IEnumerable<WorkdaySlice> Split(DateTimeOffset startUtc, DateTimeOffset endUtc)
    {
        if (endUtc <= startUtc)
            yield break;

        startUtc = startUtc.ToUniversalTime();
        endUtc = endUtc.ToUniversalTime();

        var localStartDate = DateOnly.FromDateTime(ToLocal(startUtc).DateTime);
        var localEndDate = DateOnly.FromDateTime(ToLocal(endUtc).DateTime);

        // An instant early on date D can belong to workday D-1.
        for (var day = localStartDate.AddDays(-1); day <= localEndDate; day = day.AddDays(1))
        {
            var windowStart = GetWindowStartUtc(day);
            var windowEnd = GetWindowEndUtc(day);
            var overlapStart = startUtc > windowStart ? startUtc : windowStart;
            var overlapEnd = endUtc < windowEnd ? endUtc : windowEnd;

            if (overlapEnd > overlapStart)
                yield return new WorkdaySlice(day, overlapStart, overlapEnd);
        }
    }

    public DateTimeOffset ToUtc(DateTime local)
    {
        // DST gaps normally do not touch 02:00/06:00, but choose the first real
        // instant after a gap if a time zone does place a transition there.
        var guard = 0;
        while (TimeZone.IsInvalidTime(local) && guard++ < 12)
            local = local.AddMinutes(30);

        TimeSpan offset;
        if (TimeZone.IsAmbiguousTime(local))
        {
            // The larger offset maps to the earlier UTC instant.
            offset = TimeZone.GetAmbiguousTimeOffsets(local).Max();
        }
        else
        {
            offset = TimeZone.GetUtcOffset(local);
        }

        var utc = DateTime.SpecifyKind(local - offset, DateTimeKind.Utc);
        return new DateTimeOffset(utc, TimeSpan.Zero);
    }
}
