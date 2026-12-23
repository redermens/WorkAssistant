using System.Collections.ObjectModel;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using WorkAssistant.Core;

namespace WorkAssistant.App;

public partial class AgentSettingsWindow : Window
{
    private readonly App _app;
    private readonly ObservableCollection<AgentProfile> _profiles;
    private AgentProfile? _currentProfile;
    private bool _loading = true;
    private bool _testing;

    public AgentSettingsWindow(App app)
    {
        _app = app;
        InitializeComponent();
        MaxHeight = Math.Max(600, SystemParameters.WorkArea.Height - 24);
        _profiles = new ObservableCollection<AgentProfile>(app.AgentSettings.Profiles.Select(p => p.Clone()));

        _loading = true;
        AgentsList.ItemsSource = _profiles;
        DefaultAgentBox.ItemsSource = _profiles;
        var initial = _profiles.FirstOrDefault(p => p.Id == app.AgentSettings.DefaultAgentId) ?? _profiles.FirstOrDefault();
        _currentProfile = initial;
        AgentsList.SelectedItem = initial;
        DefaultAgentBox.SelectedValue = app.AgentSettings.DefaultAgentId;
        _loading = false;
        LoadFields(initial);
    }

    private void AgentsList_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_loading || _testing)
            return;

        if (_currentProfile is not null)
            CommitFields(_currentProfile);
        _currentProfile = AgentsList.SelectedItem as AgentProfile;
        LoadFields(_currentProfile);
    }

    private void LoadFields(AgentProfile? profile)
    {
        if (profile is null)
            return;
        _loading = true;
        EnabledCheck.IsChecked = profile.Enabled;
        NameBox.Text = profile.Name;
        CommandBox.Text = profile.Command;
        ArgumentsBox.Text = string.Join(Environment.NewLine, profile.Arguments);
        TimeoutBox.Text = profile.TimeoutSeconds.ToString();
        OutputFormatBox.SelectedValue = profile.OutputFormat.ToString();
        DetectionText.Text = "点击“检测命令”确认工作助手能否找到该命令。";
        DetectionText.Foreground = Brush("MutedBrush");
        TestResultPanel.Visibility = Visibility.Collapsed;
        _loading = false;
    }

    private void CommitFields(AgentProfile profile)
    {
        if (_loading)
            return;
        var name = NameBox.Text.Trim();
        profile.Name = name.Length == 0 ? profile.Id : name;
        profile.Command = CommandBox.Text.Trim();
        profile.Arguments = ArgumentsBox.Text
            .Replace("\r\n", "\n")
            .Replace('\r', '\n')
            .Split('\n')
            .Select(line => line.Trim())
            .Where(line => line.Length > 0)
            .ToList();
        var timeout = profile.TimeoutSeconds;
        if (int.TryParse(TimeoutBox.Text.Trim(), out var parsed))
            timeout = Math.Clamp(parsed, 10, 1800);
        profile.TimeoutSeconds = timeout;
        profile.OutputFormat = ParseOutputFormat();
        profile.Enabled = EnabledCheck.IsChecked == true;
        profile.Normalize();
    }

    private AgentOutputFormat ParseOutputFormat()
    {
        if (OutputFormatBox.SelectedItem is ComboBoxItem { Tag: string tag } &&
            Enum.TryParse<AgentOutputFormat>(tag, out var format))
            return format;
        return AgentOutputFormat.PlainText;
    }

    private void EnabledCheck_Changed(object sender, RoutedEventArgs e)
    {
        if (_loading || _currentProfile is null)
            return;
        _currentProfile.Enabled = EnabledCheck.IsChecked == true;
    }

    private void NameBox_LostFocus(object sender, RoutedEventArgs e)
    {
        if (_loading || _currentProfile is null)
            return;
        var name = NameBox.Text.Trim();
        if (name.Length == 0 || name == _currentProfile.Name)
            return;
        _currentProfile.Name = name;
        var selected = _currentProfile;
        _loading = true;
        AgentsList.Items.Refresh();
        DefaultAgentBox.Items.Refresh();
        AgentsList.SelectedItem = selected;
        _loading = false;
    }

    private void Detect_Click(object sender, RoutedEventArgs e)
    {
        if (_currentProfile is null)
            return;
        CommitFields(_currentProfile);
        if (AgentCommandResolver.TryResolve(_currentProfile.Command, out var resolved, out var error) &&
            resolved is not null)
        {
            var found = resolved.BatchFilePath ?? resolved.ExecutablePath;
            DetectionText.Text = resolved.BatchFilePath is null
                ? $"已找到：{found}"
                : $"已找到：{found}（通过 cmd.exe 运行）";
            DetectionText.Foreground = Brush("AccentDarkBrush");
        }
        else
        {
            DetectionText.Text = error ?? "未找到命令。";
            DetectionText.Foreground = Brush("UrgencyCriticalBrush");
        }
    }

    private async void Test_Click(object sender, RoutedEventArgs e)
    {
        if (_testing || _currentProfile is null)
            return;
        CommitFields(_currentProfile);
        var profile = _currentProfile.Clone();
        if (profile.Command.Length == 0)
        {
            ShowError("请先填写 Agent 命令。");
            return;
        }
        HideError();
        SetTesting(true);
        ShowTestResult(isSuccess: true, $"正在调用 {profile.Name} 进行连接测试（最多等待 {profile.TimeoutSeconds} 秒）…");
        try
        {
            var result = await _app.TestAgentAsync(profile);
            if (result.Success)
            {
                var preview = result.Output.Length > 700 ? result.Output[..700] + "…" : result.Output;
                ShowTestResult(true, $"连接成功 · 用时 {result.Duration.TotalSeconds:0.0} 秒{Environment.NewLine}{preview}");
            }
            else
            {
                ShowTestResult(false, $"连接失败{Environment.NewLine}{result.Error}");
            }
        }
        catch (Exception ex)
        {
            ShowTestResult(false, $"测试发生错误：{ex.Message}");
        }
        finally
        {
            SetTesting(false);
        }
    }

    private void SetTesting(bool testing)
    {
        _testing = testing;
        AgentsList.IsEnabled = !testing;
        DefaultAgentBox.IsEnabled = !testing;
        TestButton.IsEnabled = !testing;
        DetectButton.IsEnabled = !testing;
        SaveButton.IsEnabled = !testing;
    }

    private void ShowTestResult(bool isSuccess, string message)
    {
        TestResultPanel.Visibility = Visibility.Visible;
        TestResultText.Text = message;
        TestResultPanel.Background = isSuccess ? Brush("AccentSoftBrush") : Brush("UrgencyCriticalSoftBrush");
        TestResultText.Foreground = isSuccess ? Brush("AccentDarkBrush") : Brush("UrgencyCriticalBrush");
    }

    private void Save_Click(object sender, RoutedEventArgs e)
    {
        HideError();
        if (_currentProfile is not null)
            CommitFields(_currentProfile);

        foreach (var profile in _profiles.Where(p => p.Enabled && p.Command.Length == 0))
        {
            ShowError($"“{profile.Name}”已启用，但还没有填写命令。请关闭启用开关或补全命令。");
            return;
        }

        var defaultId = DefaultAgentBox.SelectedValue as string;
        var defaultProfile = _profiles.FirstOrDefault(p => p.Id == defaultId);
        if (defaultProfile is null || !defaultProfile.Enabled || defaultProfile.Command.Length == 0)
        {
            ShowError("默认 Agent 必须处于启用状态并且有可用的命令。");
            return;
        }

        var updated = new AgentSettings
        {
            DefaultAgentId = defaultId!,
            Profiles = _profiles.Select(p => p.Clone()).ToList(),
        };
        if (!_app.TryApplyAgentSettings(updated, out var error))
        {
            ShowError(error ?? "无法保存 Agent 设置。");
            return;
        }
        DialogResult = true;
    }

    private void ShowError(string message)
    {
        ErrorText.Text = message;
        ErrorPanel.Visibility = Visibility.Visible;
    }

    private void HideError()
    {
        ErrorPanel.Visibility = Visibility.Collapsed;
        ErrorText.Text = string.Empty;
    }

    private Brush Brush(string key) => (Brush)FindResource(key);

    private void DialogClose_Click(object sender, RoutedEventArgs e) => Close();
}
