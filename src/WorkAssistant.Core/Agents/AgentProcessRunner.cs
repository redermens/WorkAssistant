using System.Diagnostics;
using System.Text;
using System.Text.RegularExpressions;

namespace WorkAssistant.Core;

public sealed record AgentRunResult(
    bool Success,
    string Output,
    string Error,
    int ExitCode,
    TimeSpan Duration,
    bool TimedOut,
    string RunDirectory);

/// <summary>
/// Runs an Agent CLI in a fresh working directory. The full prompt is always
/// written to request.md; command templates can pass its path or inline it.
/// </summary>
public sealed partial class AgentProcessRunner
{
    private readonly string _runsRoot;
    private readonly IReadOnlyDictionary<string, string>? _environmentOverrides;

    public AgentProcessRunner(string runsRoot, IReadOnlyDictionary<string, string>? environmentOverrides = null)
    {
        _runsRoot = Path.GetFullPath(runsRoot);
        _environmentOverrides = environmentOverrides;
    }

    public string RunsRoot => _runsRoot;

    public async Task<AgentRunResult> RunAsync(
        AgentProfile profile,
        string prompt,
        string title,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(profile);
        var stopwatch = Stopwatch.StartNew();
        var startedAt = DateTimeOffset.Now;

        if (!AgentCommandResolver.TryResolve(profile.Command, out var resolution, out var commandError) ||
            resolution is null)
        {
            return Failure(commandError ?? "Agent 命令无效。", -1, false, stopwatch.Elapsed, string.Empty);
        }

        var runDirectory = CreateRunDirectory(title);
        var promptPath = Path.Combine(runDirectory, "request.md");
        await File.WriteAllTextAsync(promptPath, prompt, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false), cancellationToken);

        List<string> arguments;
        try
        {
            arguments = profile.Arguments.Select(argument => argument
                .Replace("{prompt}", prompt, StringComparison.Ordinal)
                .Replace("{promptFile}", promptPath, StringComparison.Ordinal)
                .Replace("{workspace}", runDirectory, StringComparison.Ordinal)).ToList();
        }
        catch (Exception ex)
        {
            return Failure($"Agent 参数模板无效：{ex.Message}", -1, false, stopwatch.Elapsed, runDirectory);
        }

        if (resolution.BatchFilePath is not null)
        {
            // cmd.exe cannot pass literal newlines as a single command-line argument.
            arguments = arguments.Select(a => a.Replace("\r", " ").Replace("\n", " ")).ToList();
        }

        var startInfo = BuildStartInfo(resolution, arguments, runDirectory, _environmentOverrides);
        var timeout = TimeSpan.FromSeconds(Math.Clamp(profile.TimeoutSeconds, 10, 1800));
        var stdout = new StringBuilder();
        var stderr = new StringBuilder();
        var exitCode = -1;
        var timedOut = false;
        var cancelledByCaller = false;

        using var timeoutSource = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeoutSource.CancelAfter(timeout);

        try
        {
            using var process = new Process { StartInfo = startInfo };
            if (!process.Start())
                return Failure("无法启动 Agent 进程。", -1, false, stopwatch.Elapsed, runDirectory);

            // Some CLIs probe stdin. Give them an immediate EOF instead of hanging.
            process.StandardInput.Close();
            var stdoutTask = process.StandardOutput.ReadToEndAsync();
            var stderrTask = process.StandardError.ReadToEndAsync();

            try
            {
                await process.WaitForExitAsync(timeoutSource.Token);
            }
            catch (OperationCanceledException)
            {
                timedOut = !cancellationToken.IsCancellationRequested;
                cancelledByCaller = cancellationToken.IsCancellationRequested;
                try { process.Kill(entireProcessTree: true); }
                catch (InvalidOperationException) { }
                catch (System.ComponentModel.Win32Exception) { }
                try { await process.WaitForExitAsync(CancellationToken.None); }
                catch (InvalidOperationException) { }
            }

            exitCode = process.HasExited ? process.ExitCode : -1;
            stdout.Append(await stdoutTask);
            stderr.Append(await stderrTask);
        }
        catch (Exception ex) when (ex is System.ComponentModel.Win32Exception or InvalidOperationException or IOException)
        {
            return Failure($"无法运行 Agent：{ex.Message}", exitCode, timedOut, stopwatch.Elapsed, runDirectory);
        }

        stopwatch.Stop();
        var cleanOutput = CleanText(stdout.ToString());
        var cleanError = CleanText(stderr.ToString());
        var reportOutput = AgentOutputParser.Extract(profile.OutputFormat, cleanOutput);
        var success = !timedOut && !cancelledByCaller && exitCode == 0 && reportOutput.Length > 0;

        string error;
        if (success)
        {
            error = string.Empty;
        }
        else if (cancelledByCaller)
        {
            error = "已取消 Agent 调用。";
        }
        else if (timedOut)
        {
            error = $"Agent 在 {timeout.TotalSeconds:0} 秒内没有完成，已终止。";
        }
        else if (exitCode != 0)
        {
            error = $"Agent 退出码 {exitCode}：{FirstNonEmpty(cleanError, cleanOutput, "未提供错误信息")}";
        }
        else
        {
            error = "Agent 没有返回报告内容。";
        }

        var result = new AgentRunResult(success, reportOutput, error, exitCode, stopwatch.Elapsed, timedOut, runDirectory);
        TryWriteResultFile(runDirectory, title, profile.Id, startedAt, result, cleanError, cancelledByCaller);
        TryPruneOldRuns();
        return result;
    }

    private static ProcessStartInfo BuildStartInfo(
        AgentCommandResolution resolution,
        IReadOnlyList<string> arguments,
        string workingDirectory,
        IReadOnlyDictionary<string, string>? environmentOverrides)
    {
        var startInfo = new ProcessStartInfo
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            RedirectStandardInput = true,
            WorkingDirectory = workingDirectory,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
            StandardInputEncoding = Encoding.UTF8,
        };

        if (resolution.BatchFilePath is not null)
        {
            // /s makes cmd strip exactly one outer pair of quotes. Passing the raw
            // /c command avoids .NET's CommandLineToArgvW-style escaping, which
            // cmd.exe does not interpret the same way.
            startInfo.FileName = resolution.ExecutablePath;
            var commandLine = QuoteForCmd(resolution.BatchFilePath) + " " +
                              string.Join(" ", arguments.Select(QuoteForCmd));
            startInfo.Arguments = "/d /s /c \"" + commandLine.TrimEnd() + "\"";
        }
        else
        {
            startInfo.FileName = resolution.ExecutablePath;
            foreach (var argument in arguments)
                startInfo.ArgumentList.Add(argument);
        }

        // These are harmless for direct executables and make the CLIs avoid
        // progress bars / terminal colour escapes when stdout is redirected.
        if (environmentOverrides is not null)
        {
            foreach (var pair in environmentOverrides)
                startInfo.Environment[pair.Key] = pair.Value;
        }
        startInfo.Environment["NO_COLOR"] = "1";
        startInfo.Environment["TERM"] = "dumb";
        return startInfo;
    }

    private static string QuoteForCmd(string argument)
    {
        if (argument.Length == 0)
            return "\"\"";
        return "\"" + argument.Replace("\"", "\\\"") + "\"";
    }

    private string CreateRunDirectory(string title)
    {
        Directory.CreateDirectory(_runsRoot);
        var safeTitle = new string((title ?? "report").Select(c => char.IsLetterOrDigit(c) || c is '-' or '_' ? c : '-').Take(24).ToArray());
        if (safeTitle.Length == 0)
            safeTitle = "report";
        var runId = $"{DateTime.Now:yyyyMMdd-HHmmss}-{safeTitle}-{Guid.NewGuid():N}";
        var directory = Path.Combine(_runsRoot, runId);
        Directory.CreateDirectory(directory);
        return directory;
    }

    private void TryWriteResultFile(
        string runDirectory,
        string title,
        string agentId,
        DateTimeOffset startedAt,
        AgentRunResult result,
        string stderr,
        bool cancelled)
    {
        try
        {
            var record = new
            {
                title,
                agentId,
                startedAt,
                result.Duration,
                result.Success,
                result.ExitCode,
                result.TimedOut,
                cancelled,
                result.Error,
                stdout = Truncate(result.Output, 80000),
                stderr = Truncate(stderr, 20000),
            };
            var json = System.Text.Json.JsonSerializer.Serialize(record, new System.Text.Json.JsonSerializerOptions { WriteIndented = true });
            File.WriteAllText(Path.Combine(runDirectory, "result.json"), json);
        }
        catch (Exception)
        {
            // Diagnostics are best-effort and must never hide the Agent result.
        }
    }

    private void TryPruneOldRuns()
    {
        try
        {
            if (!Directory.Exists(_runsRoot))
                return;
            var cutoff = DateTime.UtcNow.AddDays(-14);
            foreach (var directory in Directory.EnumerateDirectories(_runsRoot))
            {
                if (Directory.GetLastWriteTimeUtc(directory) < cutoff)
                    Directory.Delete(directory, recursive: true);
            }
        }
        catch (Exception)
        {
        }
    }

    private AgentRunResult Failure(string error, int exitCode, bool timedOut, TimeSpan duration, string runDirectory) =>
        new(false, string.Empty, error, exitCode, duration, timedOut, runDirectory);

    private static string CleanText(string text)
    {
        var withoutAnsi = AnsiEscapeRegex().Replace(text ?? string.Empty, string.Empty);
        return withoutAnsi.Replace("\r\n", "\n").Replace('\r', '\n').Trim();
    }

    private static string FirstNonEmpty(params string[] values) =>
        Truncate(values.FirstOrDefault(v => !string.IsNullOrWhiteSpace(v))?.Trim() ?? string.Empty, 1200);

    private static string Truncate(string? text, int maxLength) =>
        string.IsNullOrEmpty(text) || text.Length <= maxLength ? text ?? string.Empty : text[..maxLength] + "…";

    [GeneratedRegex(@"\x1B(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1B\\))", RegexOptions.Compiled)]
    private static partial Regex AnsiEscapeRegex();
}
