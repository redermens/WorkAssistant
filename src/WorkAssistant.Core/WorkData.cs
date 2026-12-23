using System.Globalization;
using System.Text.Json.Serialization;

namespace WorkAssistant.Core;

public sealed class WorkData
{
    public const int CurrentSchemaVersion = 1;

    public int SchemaVersion { get; set; } = CurrentSchemaVersion;

    /// <summary>Keyed by the workday's start date (yyyy-MM-dd). Values are UTC intervals.</summary>
    public Dictionary<string, List<TimeInterval>> Days { get; set; } = new();

    [JsonIgnore]
    public int RecordedDayCount => Days.Count;

    public static string Key(DateOnly day) =>
        day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    public void Normalize()
    {
        foreach (var key in Days.Keys.ToList())
        {
            if (!DateOnly.TryParseExact(
                    key,
                    "yyyy-MM-dd",
                    CultureInfo.InvariantCulture,
                    DateTimeStyles.None,
                    out _))
            {
                Days.Remove(key);
                continue;
            }

            var merged = TimeInterval.Merge(Days[key] ?? new List<TimeInterval>());
            if (merged.Count == 0)
                Days.Remove(key);
            else
                Days[key] = merged;
        }
    }

    public bool AddInterval(DateOnly workday, TimeInterval interval)
    {
        if (interval.End <= interval.Start)
            return false;

        var key = Key(workday);
        if (!Days.TryGetValue(key, out var intervals))
        {
            intervals = new List<TimeInterval>();
            Days[key] = intervals;
        }

        intervals.Add(interval.ToUniversalTime());
        Days[key] = TimeInterval.Merge(intervals);
        return true;
    }

    public void AddSlices(IEnumerable<WorkdaySlice> slices, Action<DateOnly, TimeInterval>? onAdded = null)
    {
        foreach (var slice in slices)
        {
            var interval = new TimeInterval(slice.StartUtc, slice.EndUtc);
            if (AddInterval(slice.Workday, interval))
                onAdded?.Invoke(slice.Workday, interval);
        }
    }

    public TimeSpan GetTotal(DateOnly workday)
    {
        if (!Days.TryGetValue(Key(workday), out var intervals))
            return TimeSpan.Zero;

        var ticks = 0L;
        foreach (var interval in intervals)
            ticks += interval.Duration.Ticks;
        return TimeSpan.FromTicks(ticks);
    }

    public IReadOnlyList<TimeInterval> GetIntervals(DateOnly workday) =>
        Days.TryGetValue(Key(workday), out var intervals)
            ? intervals.ToArray()
            : Array.Empty<TimeInterval>();
}

