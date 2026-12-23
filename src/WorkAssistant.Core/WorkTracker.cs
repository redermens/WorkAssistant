namespace WorkAssistant.Core;

/// <summary>
/// Samples whether the computer is active and records the time between samples.
/// Sampling always happens on the UI thread (or under this object's lock), so
/// multiple UI timers cannot double-count the same interval.
/// </summary>
public sealed class WorkTracker
{
    private static readonly TimeSpan HeartbeatBridgeTolerance = TimeSpan.FromMilliseconds(60);

    private readonly object _gate = new();
    private readonly ITrackerClock _clock;
    private readonly WorkdayCalendar _calendar;
    private readonly WorkDataStore _store;
    private readonly WorkData _data;

    private bool _initialized;
    private DateTimeOffset _lastUtc;
    private TimeSpan _lastUnbiased;
    private bool _wasActive;
    private DateTimeOffset? _lastAccountedEndUtc;
    private bool _dirty;

    public WorkTracker(ITrackerClock clock, WorkdayCalendar calendar, WorkDataStore store, WorkData data)
    {
        _clock = clock ?? throw new ArgumentNullException(nameof(clock));
        _calendar = calendar ?? throw new ArgumentNullException(nameof(calendar));
        _store = store ?? throw new ArgumentNullException(nameof(store));
        _data = data ?? throw new ArgumentNullException(nameof(data));
    }

    /// <summary>True when there are unsaved observed intervals.</summary>
    public bool HasUnsavedChanges
    {
        get { lock (_gate) return _dirty; }
    }

    public int RecordedDayCount
    {
        get { lock (_gate) return _data.RecordedDayCount; }
    }

    /// <summary>
    /// Observe the current activity state. The elapsed time since the previous
    /// observation belongs to that previous state. Time spent asleep is removed
    /// by comparing wall-clock time with Windows' unbiased uptime.
    /// </summary>
    public void Observe(bool isActive)
    {
        lock (_gate)
        {
            var now = _clock.UtcNow;
            var unbiased = _clock.UnbiasedElapsed;

            if (!_initialized)
            {
                _initialized = true;
                _lastUtc = now;
                _lastUnbiased = unbiased;
                _wasActive = isActive;
                return;
            }

            var wallDelta = now - _lastUtc;
            var unbiasDelta = unbiased - _lastUnbiased;

            // The smaller of the two values is the amount of awake wall time since
            // the last sample. During sleep, wall time advances but unbiased time
            // does not. A wall-clock adjustment backwards produces zero elapsed.
            var elapsed = TimeSpan.Zero;
            if (wallDelta > TimeSpan.Zero && unbiasDelta > TimeSpan.Zero)
                elapsed = wallDelta < unbiasDelta ? wallDelta : unbiasDelta;

            if (_wasActive && elapsed > TimeSpan.Zero)
            {
                var end = now;
                var start = end - elapsed;

                if (_lastAccountedEndUtc is { } previousEnd)
                {
                    if (start > previousEnd && start - previousEnd <= HeartbeatBridgeTolerance)
                        start = previousEnd;
                    else if (start < previousEnd)
                        start = previousEnd;
                }

                if (end > start)
                {
                    foreach (var slice in _calendar.Split(start, end))
                    {
                        if (_data.AddInterval(slice.Workday, new TimeInterval(slice.StartUtc, slice.EndUtc)))
                            _dirty = true;
                    }
                    _lastAccountedEndUtc = end;
                }
            }

            _lastUtc = now;
            _lastUnbiased = unbiased;
            _wasActive = isActive;
        }
    }

    /// <summary>Writes pending intervals. Does nothing when no new time was observed.</summary>
    public bool Flush()
    {
        lock (_gate)
        {
            if (!_dirty)
                return false;

            _store.Save(_data);
            _dirty = false;
            return true;
        }
    }

    public TimeSpan GetTotal(DateOnly workday)
    {
        lock (_gate) return _data.GetTotal(workday);
    }

    public IReadOnlyList<TimeInterval> GetIntervals(DateOnly workday)
    {
        lock (_gate) return _data.GetIntervals(workday);
    }

    /// <summary>Returns a detached copy for diagnostics and export features.</summary>
    public WorkData Snapshot()
    {
        lock (_gate)
        {
            var copy = new WorkData { SchemaVersion = WorkData.CurrentSchemaVersion };
            foreach (var pair in _data.Days)
                copy.Days[pair.Key] = pair.Value.ToList();
            return copy;
        }
    }
}
