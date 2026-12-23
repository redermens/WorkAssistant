using System.IO;

namespace WorkAssistant.App.Services;

internal static class AppLog
{
    private static readonly object Gate = new();
    private static string? _logDirectory;

    public static void Configure(string dataDirectory)
    {
        _logDirectory = Path.Combine(dataDirectory, "logs");
    }

    public static void Error(Exception exception, string context) =>
        Write($"[{DateTimeOffset.Now:O}] ERROR {context}{Environment.NewLine}{exception}{Environment.NewLine}");

    public static void Warn(string message) =>
        Write($"[{DateTimeOffset.Now:O}] WARN {message}{Environment.NewLine}");

    private static void Write(string line)
    {
        lock (Gate)
        {
            try
            {
                if (_logDirectory is null)
                    return;
                Directory.CreateDirectory(_logDirectory);
                var path = Path.Combine(_logDirectory, "app.log");
                File.AppendAllText(path, line);
            }
            catch
            {
                // Logging must never interrupt time tracking.
            }
        }
    }
}
