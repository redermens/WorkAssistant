using System.Text.Json.Serialization;

namespace WorkAssistant.Core;

/// <summary>An interval on the UTC timeline. The end is exclusive.</summary>
public readonly record struct TimeInterval(DateTimeOffset Start, DateTimeOffset End)
{
    [JsonIgnore]
    public TimeSpan Duration => End > Start ? End - Start : TimeSpan.Zero;

    public TimeInterval ToUniversalTime() =>
        new(Start.ToUniversalTime(), End.ToUniversalTime());

    /// <summary>
    /// Sorts and merges overlapping or touching intervals.
    /// A small bridge tolerance is useful for heartbeat samples, whose endpoints can
    /// differ by a few microseconds because of clock sampling.
    /// </summary>
    public static List<TimeInterval> Merge(
        IEnumerable<TimeInterval> intervals,
        TimeSpan bridgeTolerance = default)
    {
        var sorted = intervals
            .Where(i => i.End > i.Start)
            .Select(i => i.ToUniversalTime())
            .OrderBy(i => i.Start)
            .ThenBy(i => i.End)
            .ToList();

        var merged = new List<TimeInterval>(sorted.Count);
        foreach (var next in sorted)
        {
            if (merged.Count == 0)
            {
                merged.Add(next);
                continue;
            }

            var current = merged[^1];
            var gap = next.Start - current.End;
            if (gap <= bridgeTolerance)
            {
                merged[^1] = new TimeInterval(
                    current.Start,
                    next.End > current.End ? next.End : current.End);
            }
            else
            {
                merged.Add(next);
            }
        }

        return merged;
    }

    /// <summary>Total overlap of the supplied intervals with a UTC range.</summary>
    public static TimeSpan TotalOverlap(
        IEnumerable<TimeInterval> intervals,
        DateTimeOffset startUtc,
        DateTimeOffset endUtc)
    {
        if (endUtc <= startUtc)
            return TimeSpan.Zero;

        var ticks = 0L;
        foreach (var interval in intervals)
        {
            var start = interval.Start > startUtc ? interval.Start : startUtc;
            var end = interval.End < endUtc ? interval.End : endUtc;
            if (end > start)
                ticks += (end - start).Ticks;
        }
        return TimeSpan.FromTicks(ticks);
    }
}
