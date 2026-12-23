using System.Runtime.InteropServices;

namespace WorkAssistant.App.Services;

/// <summary>Reads keyboard/mouse idle time and keeps the latest session lock state.</summary>
public sealed class ActivityMonitor
{
    [StructLayout(LayoutKind.Sequential)]
    private struct LastInputInfo
    {
        public uint Size;
        public uint TickCount;
    }

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetLastInputInfo(ref LastInputInfo lastInputInfo);

    [DllImport("kernel32.dll")]
    private static extern ulong GetTickCount64();

    private volatile bool _isLocked;

    public bool IsLocked => _isLocked;

    public void SetLocked(bool locked) => _isLocked = locked;

    public TimeSpan GetIdleTime()
    {
        var info = new LastInputInfo { Size = (uint)Marshal.SizeOf<LastInputInfo>() };
        if (!GetLastInputInfo(ref info))
            return TimeSpan.Zero;

        // LastInputInfo stores the low 32 bits of the tick count. Unsigned
        // subtraction correctly handles the 49.7-day wrap.
        var currentLow = unchecked((uint)GetTickCount64());
        var idleMilliseconds = unchecked(currentLow - info.TickCount);
        return TimeSpan.FromMilliseconds(idleMilliseconds);
    }

    public bool IsIdle(int thresholdMinutes) =>
        GetIdleTime() > TimeSpan.FromMinutes(thresholdMinutes);
}

