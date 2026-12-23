namespace WorkAssistant.Core;

public enum ReminderTickResult
{
    None,
    ShowReminder,
}

/// <summary>
/// State machine for a recurring long-work reminder. Only elapsed working time
/// passed to <see cref="Tick"/> is accumulated; being outside the work window,
/// paused, idle, or asleep resets the current stretch.
/// </summary>
public sealed class WorkReminderController
{
    private bool _enabled;
    private TimeSpan _interval = TimeSpan.FromMinutes(60);
    private TimeSpan _snooze = TimeSpan.FromMinutes(10);
    private TimeSpan _accumulated;
    private DateTimeOffset? _snoozeUntil;
    private bool _promptOpen;

    public WorkReminderController(bool enabled = true, int intervalMinutes = 60, int snoozeMinutes = 10)
    {
        Configure(enabled, intervalMinutes, snoozeMinutes);
    }

    public bool Enabled => _enabled;
    public TimeSpan Interval => _interval;
    public TimeSpan SnoozeDuration => _snooze;
    public TimeSpan Accumulated => _accumulated;
    public DateTimeOffset? SnoozeUntil => _snoozeUntil;
    public bool IsPromptOpen => _promptOpen;

    public void Configure(bool enabled, int intervalMinutes, int snoozeMinutes)
    {
        var interval = TimeSpan.FromMinutes(Math.Clamp(intervalMinutes, 1, 480));
        var snooze = TimeSpan.FromMinutes(Math.Clamp(snoozeMinutes, 1, 60));

        if (_enabled == enabled && _interval == interval && _snooze == snooze)
            return;

        _enabled = enabled;
        _interval = interval;
        _snooze = snooze;
        _accumulated = TimeSpan.Zero;
        _snoozeUntil = null;
        _promptOpen = false;
    }

    public ReminderTickResult Tick(
        TimeSpan elapsed,
        DateTimeOffset now,
        bool withinWorkday,
        bool isWorking)
    {
        if (!_enabled || !withinWorkday || !isWorking)
        {
            _accumulated = TimeSpan.Zero;
            _snoozeUntil = null;
            return ReminderTickResult.None;
        }

        if (_promptOpen)
            return ReminderTickResult.None;

        if (_snoozeUntil is { } until)
        {
            if (now >= until)
            {
                _snoozeUntil = null;
                _promptOpen = true;
                return ReminderTickResult.ShowReminder;
            }
            return ReminderTickResult.None;
        }

        if (elapsed > TimeSpan.Zero)
            _accumulated += elapsed;

        if (_accumulated >= _interval)
        {
            _accumulated = TimeSpan.Zero;
            _promptOpen = true;
            return ReminderTickResult.ShowReminder;
        }

        return ReminderTickResult.None;
    }

    public void NotifyPromptDismissed(bool snooze, DateTimeOffset now)
    {
        _promptOpen = false;
        _accumulated = TimeSpan.Zero;

        if (!_enabled)
        {
            _snoozeUntil = null;
            return;
        }

        _snoozeUntil = snooze ? now + _snooze : null;
    }

    /// <summary>Call after a real break, sleep, pause, or a reset of the work stretch.</summary>
    public void NotifyBreak()
    {
        _accumulated = TimeSpan.Zero;
        _snoozeUntil = null;
    }
}
