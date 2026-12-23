namespace WorkAssistant.Core;

/// <summary>Decides whether the current computer state should be counted.</summary>
public static class TrackingPolicy
{
    public static bool IsCountable(
        bool manualPaused,
        AppSettings settings,
        bool isLocked,
        bool isIdle)
    {
        if (manualPaused)
            return false;
        if (!settings.IdlePauseEnabled)
            return true;
        return !isLocked && !isIdle;
    }
}

