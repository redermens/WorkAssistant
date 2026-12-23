namespace WorkAssistant.Core;

public sealed class WorkDataStore : JsonFileStore
{
    public WorkDataStore(string filePath) : base(filePath)
    {
    }

    public string? LastLoadError { get; private set; }

    public WorkData Load()
    {
        var data = LoadOr(
            () => new WorkData(),
            static d =>
            {
                d.Days ??= new Dictionary<string, List<TimeInterval>>();
                d.Normalize();
                d.SchemaVersion = WorkData.CurrentSchemaVersion;
            },
            out var error);
        LastLoadError = error;
        return data;
    }

    public void Save(WorkData data) => SaveAtomic(data);
}

