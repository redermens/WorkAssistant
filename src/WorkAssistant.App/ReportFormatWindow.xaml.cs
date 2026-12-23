using System.Windows;
using WorkAssistant.Core;

namespace WorkAssistant.App;

public partial class ReportFormatWindow : Window
{
    private readonly App _app;
    private bool _loading;

    public ReportFormatWindow(App app)
    {
        _app = app;
        InitializeComponent();
        MaxHeight = Math.Max(560, SystemParameters.WorkArea.Height - 24);
        _loading = true;
        var settings = app.ReportFormatSettings;
        ConciseRadio.IsChecked = settings.Preset == ReportFormatPreset.Concise;
        DetailedRadio.IsChecked = settings.Preset == ReportFormatPreset.Detailed;
        CustomRadio.IsChecked = settings.Preset == ReportFormatPreset.Custom;
        CustomBox.Text = settings.CustomInstruction;
        _loading = false;
        UpdateCustomVisibility();
    }

    private void Preset_Changed(object sender, RoutedEventArgs e)
    {
        if (_loading)
            return;
        HideError();
        UpdateCustomVisibility();
    }

    private void UpdateCustomVisibility()
    {
        if (CustomPanel is not null)
            CustomPanel.Visibility = CustomRadio.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
    }

    private void Save_Click(object sender, RoutedEventArgs e)
    {
        HideError();
        var preset = CustomRadio.IsChecked == true
            ? ReportFormatPreset.Custom
            : ConciseRadio.IsChecked == true
                ? ReportFormatPreset.Concise
                : ReportFormatPreset.Detailed;
        var text = CustomBox.Text.Trim();
        if (preset == ReportFormatPreset.Custom && text.Length == 0)
        {
            ErrorText.Text = "自定义格式需要填写格式要求，例如希望出现的栏目、结构和语气。";
            ErrorPanel.Visibility = Visibility.Visible;
            CustomBox.Focus();
            return;
        }

        var updated = new ReportFormatSettings
        {
            Preset = preset,
            CustomInstruction = text,
        };
        if (!_app.TryApplyReportFormat(updated, out var error))
        {
            ErrorText.Text = error ?? "无法保存报告格式。";
            ErrorPanel.Visibility = Visibility.Visible;
            return;
        }
        DialogResult = true;
    }

    private void HideError()
    {
        ErrorPanel.Visibility = Visibility.Collapsed;
        ErrorText.Text = string.Empty;
    }

    private void DialogClose_Click(object sender, RoutedEventArgs e) => Close();
}
