namespace WorkAssistant.Core;

public enum AgentOutputFormat
{
    PlainText,
    OpenCodeJson,
}

public sealed class AgentProfile
{
    public string Id { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string Command { get; set; } = string.Empty;
    public List<string> Arguments { get; set; } = new();
    public int TimeoutSeconds { get; set; } = 240;
    public bool Enabled { get; set; } = true;
    public AgentOutputFormat OutputFormat { get; set; } = AgentOutputFormat.PlainText;

    public AgentProfile Clone() => new()
    {
        Id = Id,
        Name = Name,
        Command = Command,
        Arguments = Arguments?.ToList() ?? new List<string>(),
        TimeoutSeconds = TimeoutSeconds,
        Enabled = Enabled,
        OutputFormat = OutputFormat,
    };

    public void Normalize()
    {
        Id = (Id ?? string.Empty).Trim();
        Name = string.IsNullOrWhiteSpace(Name) ? Id : Name.Trim();
        Command = (Command ?? string.Empty).Trim();
        Arguments ??= new List<string>();
        TimeoutSeconds = Math.Clamp(TimeoutSeconds, 10, 1800);
    }
}

public sealed class AgentSettings
{
    public const int CurrentSchemaVersion = 1;

    public int SchemaVersion { get; set; } = CurrentSchemaVersion;
    public string DefaultAgentId { get; set; } = "opencode";
    public List<AgentProfile> Profiles { get; set; } = CreateDefaultProfiles();

    public static List<AgentProfile> CreateDefaultProfiles() => new()
    {
        new AgentProfile
        {
            Id = "opencode",
            Name = "OpenCode",
            Command = "opencode",
            Arguments = new List<string>
            {
                "run",
                "--format",
                "json",
                "--pure",
                "--model",
                "DeepSeek/deepseek-v4-pro",
                "--title",
                "WorkAssistant 日程总结",
                "--agent",
                "plan",
                "--dir",
                "{workspace}",
                "请阅读当前目录的 request.md，并严格按照其中的要求生成报告。只输出最终报告正文，不要修改任何文件。",
            },
            TimeoutSeconds = 240,
            Enabled = true,
            OutputFormat = AgentOutputFormat.OpenCodeJson,
        },
        new AgentProfile
        {
            Id = "dsh",
            Name = "DSH",
            Command = "dsh",
            Arguments = new List<string>
            {
                "--profile",
                "headless",
                "请阅读当前目录的 request.md，并严格按照其中的要求生成报告。只输出最终报告正文，不要修改任何文件。",
            },
            TimeoutSeconds = 240,
            Enabled = true,
        },
        new AgentProfile
        {
            Id = "claude",
            Name = "Claude Code",
            Command = "claude",
            Arguments = new List<string>
            {
                "-p",
                "--output-format",
                "text",
                "--max-turns",
                "4",
                "请阅读当前目录的 request.md，并严格按照其中的要求生成报告。只输出最终报告正文，不要修改任何文件。",
                "--allowedTools",
                "Read",
            },
            TimeoutSeconds = 240,
            Enabled = false,
        },
        new AgentProfile
        {
            Id = "custom",
            Name = "自定义 Agent",
            Command = string.Empty,
            Arguments = new List<string> { "{prompt}" },
            TimeoutSeconds = 180,
            Enabled = false,
        },
    };

    public void Normalize()
    {
        Profiles ??= new List<AgentProfile>();
        if (Profiles.Count == 0)
            Profiles = CreateDefaultProfiles();

        foreach (var profile in Profiles)
            profile.Normalize();

        // Ensure the three bundled integrations remain present across upgrades.
        foreach (var builtIn in CreateDefaultProfiles().Where(p => p.Id != "custom"))
        {
            if (Profiles.All(p => !string.Equals(p.Id, builtIn.Id, StringComparison.OrdinalIgnoreCase)))
                Profiles.Add(builtIn);
        }

        // Remove duplicate ids while keeping the first edited profile.
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        Profiles = Profiles.Where(p => p.Id.Length > 0 && seen.Add(p.Id)).ToList();

        if (Profiles.All(p => !p.Enabled || string.IsNullOrWhiteSpace(p.Command)))
        {
            foreach (var profile in Profiles)
                profile.Enabled = true;
        }

        if (Profiles.All(p => !string.Equals(p.Id, DefaultAgentId, StringComparison.OrdinalIgnoreCase) || !p.Enabled))
        {
            DefaultAgentId = Profiles.FirstOrDefault(p => p.Enabled)?.Id ?? Profiles[0].Id;
        }

        SchemaVersion = CurrentSchemaVersion;
    }
}

public sealed class AgentSettingsStore : JsonFileStore
{
    public AgentSettingsStore(string filePath) : base(filePath)
    {
    }

    public string? LastLoadError { get; private set; }

    public AgentSettings Load()
    {
        var settings = LoadOr(
            () => new AgentSettings(),
            static s => s.Normalize(),
            out var error);
        LastLoadError = error;
        return settings;
    }

    public void Save(AgentSettings settings)
    {
        settings.Normalize();
        SaveAtomic(settings);
    }
}
