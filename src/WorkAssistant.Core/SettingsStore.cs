namespace WorkAssistant.Core;

public sealed class SettingsStore : JsonFileStore
{
    public SettingsStore(string filePath) : base(filePath)
    {
    }

    public string? LastLoadError { get; private set; }

    public AppSettings Load()
    {
        var settings = LoadOr(
            () => new AppSettings(),
            static s => s.Normalize(),
            out var error);
        LastLoadError = error;
        return settings;
    }

    public void Save(AppSettings settings) => SaveAtomic(settings);
}

