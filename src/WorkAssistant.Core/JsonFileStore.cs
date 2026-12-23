using System.Text.Json;
using System.Text.Encodings.Web;
using System.Text.Json.Serialization;

namespace WorkAssistant.Core;

/// <summary>
/// Small, dependency-free JSON persistence helper with atomic replace.
/// </summary>
public abstract class JsonFileStore
{
    private readonly object _gate = new();
    private static readonly JsonSerializerOptions SerializerOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    protected static readonly JsonSerializerOptions Options = SerializerOptions;

    static JsonFileStore()
    {
        SerializerOptions.Converters.Add(new JsonStringEnumConverter());
    }

    protected JsonFileStore(string filePath)
    {
        if (string.IsNullOrWhiteSpace(filePath))
            throw new ArgumentException("A file path is required.", nameof(filePath));
        FilePath = Path.GetFullPath(filePath);
    }

    public string FilePath { get; }

    protected T LoadOr<T>(Func<T> createDefault, Action<T> normalize, out string? error)
    {
        lock (_gate)
        {
            error = null;
            if (!File.Exists(FilePath))
                return createDefault();

            try
            {
                var json = File.ReadAllText(FilePath);
                var loaded = JsonSerializer.Deserialize<T>(json, SerializerOptions);
                if (loaded is null)
                    throw new JsonException("The document is empty or null.");

                normalize(loaded);
                return loaded;
            }
            catch (JsonException ex)
            {
                error = $"无法读取 {Path.GetFileName(FilePath)}：{ex.Message}";
                QuarantineCorruptFile();
                return createDefault();
            }
        }
    }

    protected void SaveAtomic<T>(T value)
    {
        lock (_gate)
        {
            var directory = Path.GetDirectoryName(FilePath)
                ?? throw new InvalidOperationException("The data file has no parent directory.");
            Directory.CreateDirectory(directory);

            var tempPath = $"{FilePath}.{Guid.NewGuid():N}.tmp";
            try
            {
                var json = JsonSerializer.Serialize(value, SerializerOptions);
                File.WriteAllText(tempPath, json);
                File.Move(tempPath, FilePath, overwrite: true);
            }
            finally
            {
                if (File.Exists(tempPath))
                {
                    try { File.Delete(tempPath); }
                    catch (IOException) { }
                    catch (UnauthorizedAccessException) { }
                }
            }
        }
    }

    private void QuarantineCorruptFile()
    {
        try
        {
            var directory = Path.GetDirectoryName(FilePath);
            if (directory is null)
                return;

            var stamp = DateTime.Now.ToString("yyyyMMdd-HHmmss");
            var backup = Path.Combine(directory, $"{Path.GetFileNameWithoutExtension(FilePath)}.corrupt-{stamp}.json");
            var suffix = 1;
            while (File.Exists(backup))
                backup = Path.Combine(directory, $"{Path.GetFileNameWithoutExtension(FilePath)}.corrupt-{stamp}-{suffix++}.json");
            File.Move(FilePath, backup);
        }
        catch (IOException)
        {
            // A corrupt file that cannot be renamed will be left in place; saving
            // new valid data will replace it on the next successful flush.
        }
        catch (UnauthorizedAccessException)
        {
        }
    }
}
