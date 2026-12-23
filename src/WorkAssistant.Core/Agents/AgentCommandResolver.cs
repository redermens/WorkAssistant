using System.IO;

namespace WorkAssistant.Core;

public sealed record AgentCommandResolution(string ExecutablePath, string? BatchFilePath);

public static class AgentCommandResolver
{
    private static readonly string[] SupportedExtensions = { ".exe", ".com", ".bat", ".cmd" };

    public static bool TryResolve(string? command, out AgentCommandResolution? resolution, out string? error)
    {
        resolution = null;
        error = null;
        var raw = (command ?? string.Empty).Trim().Trim('"');
        if (raw.Length == 0)
        {
            error = "尚未填写 Agent 命令。";
            return false;
        }

        var expanded = Environment.ExpandEnvironmentVariables(raw);
        var hasDirectory = expanded.Contains('\\') || expanded.Contains('/') || Path.IsPathRooted(expanded);
        var hasExtension = Path.HasExtension(expanded);

        if (hasExtension && !SupportedExtensions.Contains(Path.GetExtension(expanded), StringComparer.OrdinalIgnoreCase))
        {
            error = $"不支持“{Path.GetExtension(expanded)}”命令，请填写 .exe、.cmd、.bat 或 .com。";
            return false;
        }

        var candidates = new List<string>();
        if (hasDirectory)
        {
            candidates.Add(expanded);
            if (!hasExtension)
            {
                foreach (var extension in SupportedExtensions)
                    candidates.Add(expanded + extension);
            }
        }
        else
        {
            var path = Environment.GetEnvironmentVariable("PATH") ?? string.Empty;
            foreach (var directory in path.Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                string candidateDirectory;
                try { candidateDirectory = Path.GetFullPath(directory.Trim('"')); }
                catch (Exception) { continue; }

                foreach (var extension in hasExtension ? new[] { string.Empty } : SupportedExtensions)
                    candidates.Add(Path.Combine(candidateDirectory, expanded + extension));
            }
        }

        foreach (var candidate in candidates)
        {
            try
            {
                var fullPath = Path.GetFullPath(candidate);
                if (!File.Exists(fullPath))
                    continue;
                if (!SupportedExtensions.Contains(Path.GetExtension(fullPath), StringComparer.OrdinalIgnoreCase))
                    continue;

                var extension = Path.GetExtension(fullPath);
                if (extension.Equals(".cmd", StringComparison.OrdinalIgnoreCase) ||
                    extension.Equals(".bat", StringComparison.OrdinalIgnoreCase))
                {
                    var comSpec = Environment.GetEnvironmentVariable("ComSpec");
                    if (string.IsNullOrWhiteSpace(comSpec))
                        comSpec = "cmd.exe";
                    resolution = new AgentCommandResolution(comSpec, fullPath);
                }
                else
                {
                    resolution = new AgentCommandResolution(fullPath, null);
                }
                return true;
            }
            catch (Exception)
            {
                // Try the next PATH entry; an invalid PATH segment must not break discovery.
            }
        }

        error = $"未找到命令“{raw}”。请确认已安装并加入 PATH，或填写可执行文件的完整路径。";
        return false;
    }
}

