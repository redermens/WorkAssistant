using System.Runtime.InteropServices;

namespace WorkAssistant.Core;

public interface ITrackerClock
{
    DateTimeOffset UtcNow { get; }

    /// <summary>Monotonic system uptime that stops while the computer sleeps or hibernates.</summary>
    TimeSpan UnbiasedElapsed { get; }
}

public sealed class SystemTrackerClock : ITrackerClock
{
    [DllImport("kernel32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool QueryUnbiasedInterruptTime(out ulong unbiasedTime);

    public DateTimeOffset UtcNow => DateTimeOffset.UtcNow;

    public TimeSpan UnbiasedElapsed
    {
        get
        {
            if (!QueryUnbiasedInterruptTime(out var value))
                throw new InvalidOperationException("Windows did not provide the unbiased interrupt time.");
            return TimeSpan.FromTicks(unchecked((long)value));
        }
    }
}

