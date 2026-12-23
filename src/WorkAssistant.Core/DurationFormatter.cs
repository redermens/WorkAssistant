using System.Globalization;

namespace WorkAssistant.Core;

public static class DurationFormatter
{
    /// <summary>Hero timer format: total hours, minutes and seconds.</summary>
    public static string Clock(TimeSpan duration)
    {
        if (duration < TimeSpan.Zero)
            duration = TimeSpan.Zero;

        var totalHours = (long)duration.TotalHours;
        return string.Create(
            CultureInfo.InvariantCulture,
            $"{totalHours:00}:{duration.Minutes:00}:{duration.Seconds:00}");
    }

    /// <summary>Human-readable summary used on cards and in the day list.</summary>
    public static string Long(TimeSpan duration, bool allowSeconds = true)
    {
        if (duration < TimeSpan.Zero)
            duration = TimeSpan.Zero;

        var totalMinutes = (long)duration.TotalMinutes;
        var hours = totalMinutes / 60;
        var minutes = totalMinutes % 60;

        if (hours == 0 && minutes == 0)
        {
            if (duration > TimeSpan.Zero)
            {
                if (allowSeconds)
                {
                    var seconds = (long)duration.TotalSeconds;
                    return seconds > 0 ? $"{seconds} 秒" : "不足 1 秒";
                }
                return "不足 1 分钟";
            }
            return "0 分钟";
        }

        if (hours == 0)
            return $"{minutes} 分钟";
        if (minutes == 0)
            return $"{hours} 小时";
        return $"{hours} 小时 {minutes} 分";
    }

    /// <summary>Compact label above a chart bar, for example "2h 15m".</summary>
    public static string Short(TimeSpan duration)
    {
        if (duration < TimeSpan.Zero)
            duration = TimeSpan.Zero;

        var totalMinutes = (long)duration.TotalMinutes;
        var hours = totalMinutes / 60;
        var minutes = totalMinutes % 60;

        if (totalMinutes == 0 && duration > TimeSpan.Zero)
            return "<1m";
        if (hours > 0 && minutes > 0)
            return $"{hours}h {minutes:00}m";
        if (hours > 0)
            return $"{hours}h";
        return $"{minutes}m";
    }
}
