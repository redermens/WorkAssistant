using System.IO;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;
using Microsoft.Win32;
using WorkAssistant.App.Services;
using WorkAssistant.Core;

namespace WorkAssistant.App.Views;

public partial class ReportsPage : UserControl
{
    private App? _app;
    private bool _initialized;
    private bool _busy;
    private bool _suppressAgentChange;
    private ReportPeriodType _type = ReportPeriodType.Week;
    private ReportPeriod? _period;
    private ReportRecord? _shownReport;
    private DispatcherTimer? _copyResetTimer;

    public ReportsPage()
    {
        InitializeComponent();
    }

    public void Initialize(App app)
    {
        _app = app;
        _type = ReportPeriodType.Week;
        _period = ReportPeriodFactory.Current(_type, DateTimeOffset.UtcNow, app.Calendar.TimeZone);
        _initialized = true;
        LoadPeriod(_period, preferReportAgent: true);
    }

    public void OnActivated()
    {
        if (_app is null)
            return;
        if (!_initialized)
        {
            Initialize(_app);
            return;
        }

        if (_period is null)
            _period = ReportPeriodFactory.Current(_type, DateTimeOffset.UtcNow, _app.Calendar.TimeZone);
        UpdateFormatSummary();
        var preferred = _shownReport?.AgentId ?? AgentCombo.SelectedValue as string ?? _app.AgentSettings.DefaultAgentId;
        PopulateAgents(preferred);
        UpdatePeriodUi();
        ShowReportForPeriod();
    }

    private void LoadPeriod(ReportPeriod period, bool preferReportAgent)
    {
        _period = period;
        UpdatePeriodUi();
        var report = _app!.FindReport(period.Key);
        _shownReport = report;
        if (preferReportAgent)
            PopulateAgents(report?.AgentId ?? _app.AgentSettings.DefaultAgentId);
        ShowReportForPeriod();
    }

    private void PopulateAgents(string? preferredId)
    {
        if (_app is null)
            return;
        var agents = _app.GetEnabledAgentsSnapshot();
        var priorSelection = preferredId ?? AgentCombo.SelectedValue as string;
        _suppressAgentChange = true;
        AgentCombo.ItemsSource = agents;
        var target = agents.FirstOrDefault(a => string.Equals(a.Id, priorSelection, StringComparison.OrdinalIgnoreCase))
                     ?? agents.FirstOrDefault(a => string.Equals(a.Id, _app.AgentSettings.DefaultAgentId, StringComparison.OrdinalIgnoreCase))
                     ?? agents.FirstOrDefault();
        AgentCombo.SelectedValue = target?.Id;
        _suppressAgentChange = false;
        UpdateFormatSummary();
        UpdateEmptyHint();
        UpdateBusyState();
    }

    private void UpdatePeriodUi()
    {
        if (_app is null || _period is null)
            return;
        PeriodLabelText.Text = _period.Label;
        PeriodRangeText.Text = $"·  {_period.RangeLabel}";
        var current = ReportPeriodFactory.Current(_type, DateTimeOffset.UtcNow, _app.Calendar.TimeZone);
        PeriodTypeTextState(_type);
        PreviousPeriodButton.IsEnabled = !_busy;
        NextPeriodButton.IsEnabled = !_busy && _period.StartDate < current.StartDate;
        ThisPeriodButton.Visibility = _period.StartDate == current.StartDate ? Visibility.Collapsed : Visibility.Visible;
        ThisPeriodButton.IsEnabled = !_busy;
    }

    private void PeriodTypeTextState(ReportPeriodType type)
    {
        WeekRadio.IsChecked = type == ReportPeriodType.Week;
        MonthRadio.IsChecked = type == ReportPeriodType.Month;
        QuarterRadio.IsChecked = type == ReportPeriodType.Quarter;
    }

    private void UpdateFormatSummary()
    {
        if (_app is not null)
            FormatSummaryText.Text = $"当前格式：{_app.ReportFormatSettings.FormatName}";
    }

    private void UpdateEmptyHint()
    {
        if (_app is null)
            return;
        var agent = AgentCombo.SelectedItem as AgentProfile;
        EmptyHint.Text = agent is null
            ? "没有启用的 Agent，请先在“Agent 设置”中启用并检测命令。"
            : $"当前格式：{_app.ReportFormatSettings.FormatName}  ·  将使用 {agent.Name}";
    }

    private void ShowReportForPeriod()
    {
        if (_app is null || _period is null)
            return;
        var report = _app.FindReport(_period.Key);
        _shownReport = report;
        var typeName = PlanMetadata.ReportLabel(_period.Type);
        if (report is null)
        {
            ReportCard.Visibility = Visibility.Collapsed;
            EmptyState.Visibility = Visibility.Visible;
            EmptyTitle.Text = $"还没有{typeName}";
            EmptyHint.Text = string.Empty;
            UpdateEmptyHint();
            GenerateButton.Content = $"生成{typeName}";
            GenerateButton.IsEnabled = !_busy && AgentCombo.Items.Count > 0;
            return;
        }

        EmptyState.Visibility = Visibility.Collapsed;
        ReportCard.Visibility = Visibility.Visible;
        ReportTitle.Text = $"{typeName} · {report.PeriodLabel}";
        var localGenerated = TimeZoneInfo.ConvertTime(report.GeneratedAt, _app.Calendar.TimeZone);
        var worked = DurationFormatter.Long(TimeSpan.FromSeconds(report.WorkedSeconds));
        ReportMeta.Text = $"生成于 {localGenerated:yyyy年M月d日 HH:mm}  ·  {report.AgentName}  ·  {report.FormatName}  ·  本期计时 {worked}";
        ReportViewer.Document = MarkdownFlowDocumentBuilder.Build(report.Content);
        GenerateButton.Content = "重新生成本期总结";
        GenerateButton.IsEnabled = !_busy && AgentCombo.Items.Count > 0;
    }

    private void PeriodType_Checked(object sender, RoutedEventArgs e)
    {
        if (_app is null || !_initialized || _busy || sender is not RadioButton { Tag: string tag } ||
            !Enum.TryParse<ReportPeriodType>(tag, out var type))
            return;
        if (_type == type)
            return;
        _type = type;
        LoadPeriod(
            ReportPeriodFactory.Current(type, DateTimeOffset.UtcNow, _app.Calendar.TimeZone),
            preferReportAgent: true);
    }

    private void PreviousPeriod_Click(object sender, RoutedEventArgs e)
    {
        if (_app is null || _period is null || _busy)
            return;
        LoadPeriod(ReportPeriodFactory.Shift(_period, -1, _app.Calendar.TimeZone), preferReportAgent: true);
    }

    private void NextPeriod_Click(object sender, RoutedEventArgs e)
    {
        if (_app is null || _period is null || _busy)
            return;
        var current = ReportPeriodFactory.Current(_type, DateTimeOffset.UtcNow, _app.Calendar.TimeZone);
        var next = ReportPeriodFactory.Shift(_period, 1, _app.Calendar.TimeZone);
        if (next.StartDate > current.StartDate)
            return;
        LoadPeriod(next, preferReportAgent: true);
    }

    private void ThisPeriod_Click(object sender, RoutedEventArgs e)
    {
        if (_app is null || _busy)
            return;
        LoadPeriod(
            ReportPeriodFactory.Current(_type, DateTimeOffset.UtcNow, _app.Calendar.TimeZone),
            preferReportAgent: true);
    }

    private void AgentCombo_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_suppressAgentChange || _app is null)
            return;
        UpdateEmptyHint();
        if (!_busy)
            GenerateButton.IsEnabled = AgentCombo.Items.Count > 0;
    }

    private async void Generate_Click(object sender, RoutedEventArgs e)
    {
        if (_app is null || _busy || _period is null)
            return;
        if (AgentCombo.SelectedItem is not AgentProfile agent)
        {
            ShowError("没有可用的报告 Agent。请先打开“Agent 设置”，启用至少一个 Agent 并检测命令。");
            return;
        }

        var period = _period;
        SetBusy(true, $"正在调用 {agent.Name} 生成「{period.Label}」{PlanMetadata.ReportLabel(period.Type)}，请稍候…");
        try
        {
            var (report, error) = await _app.GenerateReportAsync(period, agent.Id);
            if (report is null)
                ShowError(error ?? "Agent 没有返回可用的总结报告。");
        }
        catch (Exception ex)
        {
            ShowError($"生成总结时发生错误：{ex.Message}");
        }
        finally
        {
            SetBusy(false, string.Empty);
            if (_app is not null && _period is not null && _period.Key == period.Key)
                LoadPeriod(_period, preferReportAgent: true);
        }
    }

    private void SetBusy(bool busy, string message)
    {
        _busy = busy;
        BusyBanner.Visibility = busy ? Visibility.Visible : Visibility.Collapsed;
        BusyText.Text = message;
        UpdateBusyState();
    }

    private void UpdateBusyState()
    {
        var enabled = !_busy;
        WeekRadio.IsEnabled = enabled;
        MonthRadio.IsEnabled = enabled;
        QuarterRadio.IsEnabled = enabled;
        AgentCombo.IsEnabled = enabled;
        FormatButton.IsEnabled = enabled;
        AgentSettingsButton.IsEnabled = enabled;
        if (_app is not null && _period is not null)
        {
            PreviousPeriodButton.IsEnabled = enabled;
            var current = ReportPeriodFactory.Current(_type, DateTimeOffset.UtcNow, _app.Calendar.TimeZone);
            NextPeriodButton.IsEnabled = enabled && _period.StartDate < current.StartDate;
            ThisPeriodButton.IsEnabled = enabled;
        }
        GenerateButton.IsEnabled = enabled && AgentCombo.Items.Count > 0;
    }

    private void ReportFormat_Click(object sender, RoutedEventArgs e)
    {
        if (_app is null || Window.GetWindow(this) is not { } owner)
            return;
        _app.OpenReportFormat(owner);
        UpdateFormatSummary();
        UpdateEmptyHint();
        if (_shownReport is null)
            ShowReportForPeriod();
    }

    private void AgentSettings_Click(object sender, RoutedEventArgs e)
    {
        if (_app is null || Window.GetWindow(this) is not { } owner)
            return;
        _app.OpenAgentSettings(owner);
        var preferred = AgentCombo.SelectedValue as string ?? _app.AgentSettings.DefaultAgentId;
        PopulateAgents(preferred);
        if (_shownReport is null)
            ShowReportForPeriod();
    }

    private void Copy_Click(object sender, RoutedEventArgs e)
    {
        if (_shownReport is null)
            return;
        try
        {
            Clipboard.SetText(_shownReport.Content);
            CopyButton.Content = "已复制";
            _copyResetTimer?.Stop();
            _copyResetTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1.6) };
            _copyResetTimer.Tick += (_, _) =>
            {
                _copyResetTimer?.Stop();
                CopyButton.Content = "复制";
            };
            _copyResetTimer.Start();
        }
        catch (Exception ex)
        {
            ShowError($"无法写入剪贴板：{ex.Message}");
        }
    }

    private void Export_Click(object sender, RoutedEventArgs e)
    {
        if (_shownReport is null)
            return;
        var safeLabel = _shownReport.PeriodLabel.Replace(' ', '-').Replace("第", string.Empty);
        var dialog = new SaveFileDialog
        {
            Title = "导出 Markdown 报告",
            Filter = "Markdown 文件 (*.md)|*.md|文本文件 (*.txt)|*.txt",
            FileName = $"{safeLabel}-{PlanMetadata.ReportLabel(_shownReport.PeriodType)}.md",
            DefaultExt = ".md",
            AddExtension = true,
            OverwritePrompt = true,
        };
        if (dialog.ShowDialog(Window.GetWindow(this)) != true)
            return;
        try
        {
            File.WriteAllText(dialog.FileName, _shownReport.Content, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
            ShowInformation($"报告已导出到：\n{dialog.FileName}", "导出成功");
        }
        catch (Exception ex)
        {
            ShowError($"无法导出报告：{ex.Message}");
        }
    }

    private void ShowError(string message)
    {
        var owner = Window.GetWindow(this);
        if (owner is null)
            MessageBox.Show(message, "报告生成失败", MessageBoxButton.OK, MessageBoxImage.Warning);
        else
            MessageBox.Show(owner, message, "报告生成失败", MessageBoxButton.OK, MessageBoxImage.Warning);
    }

    private void ShowInformation(string message, string title)
    {
        var owner = Window.GetWindow(this);
        if (owner is null)
            MessageBox.Show(message, title, MessageBoxButton.OK, MessageBoxImage.Information);
        else
            MessageBox.Show(owner, message, title, MessageBoxButton.OK, MessageBoxImage.Information);
    }
}
