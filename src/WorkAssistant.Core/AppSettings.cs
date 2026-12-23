namespace WorkAssistant.Core;

public sealed class AppSettings
{
    public const int DefaultIdleThresholdMinutes = 5;
    public const int MinimumIdleThresholdMinutes = 1;
    public const int MaximumIdleThresholdMinutes = 120;

    /// <summary>
    /// Off by default: count whenever the computer is awake and the assistant is
    /// running. When on, lock screen and idle time pause the timer.
    /// </summary>
    public bool IdlePauseEnabled { get; set; }

    public int IdleThresholdMinutes { get; set; } = DefaultIdleThresholdMinutes;

    public bool MinimizeToTrayOnClose { get; set; } = true;

    public bool ShowTrayHintOnFirstClose { get; set; } = true;

    public bool WorkReminderEnabled { get; set; } = true;

    public int WorkReminderIntervalMinutes { get; set; } = 60;

    public int WorkReminderSnoozeMinutes { get; set; } = 10;

    public AppSettings Clone() => (AppSettings)MemberwiseClone();

    public void Normalize()
    {
        IdleThresholdMinutes = Math.Clamp(
            IdleThresholdMinutes,
            MinimumIdleThresholdMinutes,
            MaximumIdleThresholdMinutes);
        WorkReminderIntervalMinutes = Math.Clamp(WorkReminderIntervalMinutes, 1, 480);
        WorkReminderSnoozeMinutes = Math.Clamp(WorkReminderSnoozeMinutes, 1, 60);
    }
}
