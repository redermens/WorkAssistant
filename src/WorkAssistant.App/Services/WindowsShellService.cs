using System.Diagnostics;
using System.IO;

namespace WorkAssistant.App.Services;

public static class WindowsShellService
{
    public static void OpenFolder(string folderPath)
    {
        Directory.CreateDirectory(folderPath);
        Process.Start(new ProcessStartInfo("explorer.exe", $"\"{folderPath}\"")
        {
            UseShellExecute = true,
        });
    }
}
