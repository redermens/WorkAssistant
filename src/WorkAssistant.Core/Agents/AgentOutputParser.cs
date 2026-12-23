using System.Text;
using System.Text.Json;

namespace WorkAssistant.Core;

/// <summary>Normalizes CLI-specific output into the report text shown to the user.</summary>
public static class AgentOutputParser
{
    public static string Extract(AgentOutputFormat format, string rawOutput) =>
        format == AgentOutputFormat.OpenCodeJson
            ? ExtractOpenCodeJson(rawOutput)
            : rawOutput.Trim();

    /// <summary>
    /// OpenCode emits newline-delimited JSON events. Tool steps can produce interim
    /// text, so retain text from the final step only.
    /// </summary>
    private static string ExtractOpenCodeJson(string rawOutput)
    {
        if (string.IsNullOrWhiteSpace(rawOutput))
            return string.Empty;

        var lastStep = new List<string>();
        var sawEvent = false;

        foreach (var line in rawOutput.Split('\n'))
        {
            var trimmed = line.Trim();
            if (trimmed.Length == 0 || trimmed[0] != '{')
                continue;

            try
            {
                using var document = JsonDocument.Parse(trimmed);
                var root = document.RootElement;
                if (root.ValueKind != JsonValueKind.Object ||
                    !root.TryGetProperty("type", out var typeElement) ||
                    typeElement.ValueKind != JsonValueKind.String)
                    continue;

                var type = typeElement.GetString();
                if (type == "step_start")
                {
                    sawEvent = true;
                    lastStep.Clear();
                }
                else if (type == "text" &&
                         root.TryGetProperty("part", out var part) &&
                         part.ValueKind == JsonValueKind.Object &&
                         part.TryGetProperty("text", out var text) &&
                         text.ValueKind == JsonValueKind.String)
                {
                    sawEvent = true;
                    var value = text.GetString();
                    if (!string.IsNullOrWhiteSpace(value))
                        lastStep.Add(value.Trim());
                }
            }
            catch (JsonException)
            {
                // Non-event lines (warnings/logs) are ignored.
            }
        }

        if (!sawEvent)
            return string.Empty;

        var builder = new StringBuilder();
        foreach (var text in lastStep)
        {
            if (builder.Length > 0)
                builder.Append("\n\n");
            builder.Append(text);
        }
        return builder.ToString().Trim();
    }
}
