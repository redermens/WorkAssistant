using System.Text;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Documents;
using System.Windows.Media;
using WorkAssistant.Core;

namespace WorkAssistant.App.Services;

/// <summary>
/// A deliberately small Markdown renderer for Agent reports. It supports the
/// constructs our report prompts request plus tables and fenced code, without
/// executing any HTML or scripts from model output.
/// </summary>
public static partial class MarkdownFlowDocumentBuilder
{
    private static readonly Brush Ink = Frozen(23, 51, 47);
    private static readonly Brush Muted = Frozen(100, 120, 113);
    private static readonly Brush AccentDark = Frozen(27, 119, 108);
    private static readonly Brush AccentSoft = Frozen(232, 243, 239);
    private static readonly Brush CodeBackground = Frozen(241, 246, 242);
    private static readonly Brush Line = Frozen(224, 233, 227);
    private static readonly FontFamily BodyFont = new("Microsoft YaHei UI");
    private static readonly FontFamily MonoFont = new("Consolas");

    public static FlowDocument Build(string markdown)
    {
        var document = new FlowDocument
        {
            FontFamily = BodyFont,
            FontSize = 13,
            Foreground = Ink,
            PagePadding = new Thickness(0),
            Background = Brushes.Transparent,
        };

        var lines = (markdown ?? string.Empty).Replace("\r\n", "\n").Replace('\r', '\n').Split('\n');
        var paragraph = new List<string>();
        var inCode = false;
        var code = new List<string>();
        var i = 0;

        void FlushParagraph()
        {
            if (paragraph.Count == 0)
                return;
            var p = new Paragraph
            {
                Margin = new Thickness(0, 0, 0, 8),
                LineHeight = 22,
                TextAlignment = TextAlignment.Left,
            };
            for (var n = 0; n < paragraph.Count; n++)
            {
                if (n > 0)
                    p.Inlines.Add(new LineBreak());
                AppendInlines(p.Inlines, paragraph[n]);
            }
            document.Blocks.Add(p);
            paragraph.Clear();
        }

        while (i < lines.Length)
        {
            var raw = lines[i];
            var line = raw.Trim();

            if (line.StartsWith("```", StringComparison.Ordinal))
            {
                FlushParagraph();
                if (inCode)
                {
                    AddCode(document, code);
                    code.Clear();
                }
                inCode = !inCode;
                i++;
                continue;
            }

            if (inCode)
            {
                code.Add(raw);
                i++;
                continue;
            }

            if (line.Length == 0)
            {
                FlushParagraph();
                i++;
                continue;
            }

            var heading = HeadingRegex().Match(line);
            if (heading.Success)
            {
                FlushParagraph();
                var level = Math.Clamp(heading.Groups[1].Length, 1, 4);
                var paragraphHeading = new Paragraph
                {
                    FontSize = level switch { 1 => 22, 2 => 18, 3 => 15.5, _ => 14 },
                    FontWeight = level <= 2 ? FontWeights.Bold : FontWeights.SemiBold,
                    Foreground = level == 2 ? AccentDark : Ink,
                    Margin = new Thickness(0, level <= 2 ? 15 : 11, 0, level <= 2 ? 7 : 5),
                    TextAlignment = TextAlignment.Left,
                };
                AppendInlines(paragraphHeading.Inlines, heading.Groups[2].Value.Trim());
                document.Blocks.Add(paragraphHeading);
                i++;
                continue;
            }

            if (HorizontalRuleRegex().IsMatch(line))
            {
                FlushParagraph();
                document.Blocks.Add(new Paragraph
                {
                    BorderBrush = Line,
                    BorderThickness = new Thickness(0, 0, 0, 1),
                    Margin = new Thickness(0, 7, 0, 10),
                });
                i++;
                continue;
            }

            if (line.StartsWith('>'))
            {
                FlushParagraph();
                var quoteText = line[1..].TrimStart();
                var quote = new Paragraph
                {
                    Margin = new Thickness(0, 3, 0, 8),
                    Padding = new Thickness(11, 4, 8, 4),
                    BorderBrush = AccentSoft,
                    BorderThickness = new Thickness(3, 0, 0, 0),
                    Foreground = Muted,
                    Background = Frozen(247, 250, 247),
                    TextAlignment = TextAlignment.Left,
                };
                AppendInlines(quote.Inlines, quoteText);
                document.Blocks.Add(quote);
                i++;
                continue;
            }

            if (IsTableLine(line))
            {
                var tableLines = new List<string>();
                while (i < lines.Length && IsTableLine(lines[i].Trim()))
                {
                    tableLines.Add(lines[i].Trim());
                    i++;
                }
                if (tableLines.Count >= 2 && IsTableSeparator(tableLines[1]))
                {
                    FlushParagraph();
                    document.Blocks.Add(BuildTable(tableLines));
                }
                else
                {
                    foreach (var tableLine in tableLines)
                        paragraph.Add(tableLine);
                }
                continue;
            }

            var bullet = BulletRegex().Match(raw);
            if (bullet.Success)
            {
                FlushParagraph();
                var list = new List { MarkerStyle = TextMarkerStyle.Disc, Margin = new Thickness(18, 2, 0, 8) };
                while (i < lines.Length)
                {
                    var next = BulletRegex().Match(lines[i]);
                    if (!next.Success)
                        break;
                    list.ListItems.Add(BuildListItem(next.Groups[1].Value.Trim()));
                    i++;
                }
                document.Blocks.Add(list);
                continue;
            }

            var numbered = NumberedRegex().Match(raw);
            if (numbered.Success)
            {
                FlushParagraph();
                var start = int.Parse(numbered.Groups[1].Value);
                var list = new List
                {
                    MarkerStyle = TextMarkerStyle.Decimal,
                    StartIndex = start,
                    Margin = new Thickness(20, 2, 0, 8),
                };
                while (i < lines.Length)
                {
                    var next = NumberedRegex().Match(lines[i]);
                    if (!next.Success)
                        break;
                    list.ListItems.Add(BuildListItem(next.Groups[2].Value.Trim()));
                    i++;
                }
                document.Blocks.Add(list);
                continue;
            }

            paragraph.Add(line);
            i++;
        }

        FlushParagraph();
        if (inCode && code.Count > 0)
            AddCode(document, code);
        if (document.Blocks.Count == 0)
            document.Blocks.Add(new Paragraph(new Run("报告内容为空。")));
        return document;
    }

    private static ListItem BuildListItem(string text)
    {
        var p = new Paragraph
        {
            Margin = new Thickness(0, 1, 0, 3),
            LineHeight = 21,
            TextAlignment = TextAlignment.Left,
        };
        AppendInlines(p.Inlines, text);
        return new ListItem(p);
    }

    private static void AddCode(FlowDocument document, IReadOnlyList<string> lines)
    {
        var p = new Paragraph
        {
            Background = CodeBackground,
            FontFamily = MonoFont,
            FontSize = 11.5,
            Foreground = Frozen(40, 68, 62),
            Margin = new Thickness(0, 4, 0, 10),
            Padding = new Thickness(11, 8, 11, 8),
            TextAlignment = TextAlignment.Left,
        };
        for (var i = 0; i < lines.Count; i++)
        {
            if (i > 0)
                p.Inlines.Add(new LineBreak());
            p.Inlines.Add(new Run(lines[i]));
        }
        document.Blocks.Add(p);
    }

    private static Table BuildTable(IReadOnlyList<string> lines)
    {
        var rows = lines.Select(line => line.Trim().Trim('|').Split('|').Select(c => c.Trim()).ToArray()).ToList();
        var columnCount = rows.Max(r => r.Length);
        var table = new Table
        {
            CellSpacing = 0,
            Margin = new Thickness(0, 5, 0, 11),
            BorderBrush = Line,
            BorderThickness = new Thickness(1),
        };
        for (var c = 0; c < columnCount; c++)
            table.Columns.Add(new TableColumn());
        var group = new TableRowGroup();
        table.RowGroups.Add(group);

        for (var r = 0; r < rows.Count; r++)
        {
            if (r == 1 && IsTableSeparator(lines[1]))
                continue;
            var tableRow = new TableRow();
            for (var c = 0; c < columnCount; c++)
            {
                var text = c < rows[r].Length ? rows[r][c] : string.Empty;
                var p = new Paragraph
                {
                    Margin = new Thickness(0),
                    LineHeight = 19,
                    TextAlignment = TextAlignment.Left,
                };
                if (r == 0)
                {
                    p.FontWeight = FontWeights.SemiBold;
                    p.Foreground = AccentDark;
                }
                AppendInlines(p.Inlines, text);
                var cell = new TableCell(p)
                {
                    Padding = new Thickness(8, 5, 8, 5),
                    BorderBrush = Line,
                    BorderThickness = new Thickness(0, 0, 1, 1),
                };
                if (r == 0)
                    cell.Background = AccentSoft;
                tableRow.Cells.Add(cell);
            }
            group.Rows.Add(tableRow);
        }
        return table;
    }

    private static bool IsTableLine(string line) => line.Length >= 2 && line.StartsWith('|') && line.EndsWith('|');

    private static bool IsTableSeparator(string line) =>
        IsTableLine(line) && line.Trim('|').Split('|').All(cell =>
        {
            var value = cell.Trim();
            return value.Length >= 3 && value.All(ch => ch is '-' or ':' or ' ');
        });

    private static void AppendInlines(InlineCollection inlines, string text)
    {
        var position = 0;
        foreach (Match match in InlineRegex().Matches(text))
        {
            if (match.Index > position)
                inlines.Add(new Run(text[position..match.Index]));

            if (match.Groups[1].Success)
            {
                inlines.Add(new Bold(new Run(match.Groups[1].Value)));
            }
            else if (match.Groups[2].Success)
            {
                inlines.Add(new Run(match.Groups[2].Value)
                {
                    FontFamily = MonoFont,
                    FontSize = 11.5,
                    Background = CodeBackground,
                });
            }
            else if (match.Groups[3].Success)
            {
                inlines.Add(new Italic(new Run(match.Groups[3].Value)));
            }
            else if (match.Groups[4].Success)
            {
                inlines.Add(new Run(match.Groups[4].Value));
            }
            position = match.Index + match.Length;
        }
        if (position < text.Length)
            inlines.Add(new Run(text[position..]));
    }

    private static SolidColorBrush Frozen(byte r, byte g, byte b)
    {
        var brush = new SolidColorBrush(Color.FromRgb(r, g, b));
        brush.Freeze();
        return brush;
    }

    [GeneratedRegex(@"^(#{1,6})\s+(.+)$")]
    private static partial Regex HeadingRegex();

    [GeneratedRegex(@"^\s*[-*+]\s+(.+)$")]
    private static partial Regex BulletRegex();

    [GeneratedRegex(@"^\s*(\d+)[.)]\s+(.+)$")]
    private static partial Regex NumberedRegex();

    [GeneratedRegex(@"^\s*(?:[-*_]\s*){3,}$")]
    private static partial Regex HorizontalRuleRegex();

    [GeneratedRegex(@"\*\*(.+?)\*\*|`([^`]+)`|\*([^*]+)\*|\[([^\]]+)\]\([^)]+\)")]
    private static partial Regex InlineRegex();
}
