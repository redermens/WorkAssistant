namespace WorkAssistant.Core;

public enum ReportFormatPreset
{
    Concise,
    Detailed,
    Custom,
}

public sealed class ReportFormatSettings
{
    public const int CurrentSchemaVersion = 1;

    public int SchemaVersion { get; set; } = CurrentSchemaVersion;

    public ReportFormatPreset Preset { get; set; } = ReportFormatPreset.Detailed;

    public string CustomInstruction { get; set; } = string.Empty;

    public ReportFormatSettings Clone() => (ReportFormatSettings)MemberwiseClone();

    public void Normalize()
    {
        CustomInstruction = (CustomInstruction ?? string.Empty).Trim();
        if (Preset == ReportFormatPreset.Custom && CustomInstruction.Length == 0)
            Preset = ReportFormatPreset.Detailed;
        SchemaVersion = CurrentSchemaVersion;
    }

    public string FormatName => GetFormatName(Preset);

    public string GetInstruction() => GetInstruction(Preset, CustomInstruction);

    public static string GetFormatName(ReportFormatPreset preset) => preset switch
    {
        ReportFormatPreset.Concise => "简洁要点",
        ReportFormatPreset.Detailed => "详细复盘",
        ReportFormatPreset.Custom => "自定义格式",
        _ => "详细复盘",
    };

    public static string GetInstruction(ReportFormatPreset preset, string customInstruction) => preset switch
    {
        ReportFormatPreset.Concise =>
            "使用简体中文 Markdown，控制在 200 字以内。先用 3–5 条要点说明本期已完成任务与关键交付，再列出风险或下一步（各最多 2 条）。不要写空话。",
        ReportFormatPreset.Detailed =>
            "使用简体中文 Markdown。请按以下结构输出：\n" +
            "## 本期概览\n用 2–4 句话概括工作时长和任务完成情况。\n" +
            "## 已完成任务\n逐项列出任务名称、交付结果和完成时间；没有则明确说明。\n" +
            "## 进行中与逾期\n列出仍需推进的任务、截止时间和风险；没有则写“无”。\n" +
            "## 下期建议\n给出 2–4 条具体、可执行的建议。",
        ReportFormatPreset.Custom => string.IsNullOrWhiteSpace(customInstruction)
            ? GetInstruction(ReportFormatPreset.Detailed, string.Empty)
            : customInstruction.Trim(),
        _ => GetInstruction(ReportFormatPreset.Detailed, string.Empty),
    };
}

public sealed class ReportFormatStore : JsonFileStore
{
    public ReportFormatStore(string filePath) : base(filePath)
    {
    }

    public string? LastLoadError { get; private set; }

    public ReportFormatSettings Load()
    {
        var settings = LoadOr(
            () => new ReportFormatSettings(),
            static s => s.Normalize(),
            out var error);
        LastLoadError = error;
        return settings;
    }

    public void Save(ReportFormatSettings settings)
    {
        settings.Normalize();
        SaveAtomic(settings);
    }
}

