using System.Windows;
using System.Windows.Controls;
using WorkAssistant.Core;

namespace WorkAssistant.App;

public partial class SettingsWindow : Window
{
    private static readonly int[] Thresholds = { 1, 3, 5, 10, 15, 30 };
    private static readonly int[] ReminderIntervals = { 25, 45, 60, 90, 120 };
    private static readonly int[] ReminderSnoozes = { 5, 10, 15, 30 };
    private readonly App _app;

    public SettingsWindow(App app)
    {
        _app = app;
        InitializeComponent();
        MaxHeight = Math.Max(580, SystemParameters.WorkArea.Height - 24);
        Populate();
    }

    private void Populate()
    {
        var settings = _app.Settings;
        DataPathText.Text = _app.DataDirectory;
        MinimizeToTrayCheck.IsChecked = settings.MinimizeToTrayOnClose;
        StartWithWindowsCheck.IsChecked = _app.IsAutoStartEnabled();

        var thresholdIndex = Array.IndexOf(Thresholds, settings.IdleThresholdMinutes);
        IdleThresholdBox.SelectedIndex = thresholdIndex >= 0
            ? thresholdIndex
            : Array.IndexOf(Thresholds, AppSettings.DefaultIdleThresholdMinutes);
        IdlePauseCheck.IsChecked = settings.IdlePauseEnabled;
        UpdateIdleControls();
        WorkReminderCheck.IsChecked = settings.WorkReminderEnabled;
        SelectOption(ReminderIntervalBox, settings.WorkReminderIntervalMinutes);
        SelectOption(ReminderSnoozeBox, settings.WorkReminderSnoozeMinutes);
        UpdateReminderControls();
    }

    private void IdlePauseCheck_Changed(object sender, RoutedEventArgs e) => UpdateIdleControls();

    private void DialogClose_Click(object sender, RoutedEventArgs e) => Close();

    private static void SelectOption(ComboBox box, int value)
    {
        for (var i = 0; i < box.Items.Count; i++)
        {
            if (box.Items[i] is ComboBoxItem { Tag: string tag } && int.TryParse(tag, out var parsed) && parsed == value)
            {
                box.SelectedIndex = i;
                return;
            }
        }
        box.Items.Add(new ComboBoxItem { Content = $"{value} 分钟", Tag = value.ToString() });
        box.SelectedIndex = box.Items.Count - 1;
    }

    private static int ReadOption(ComboBox box, int fallback)
    {
        if (box.SelectedItem is ComboBoxItem { Tag: string tag } && int.TryParse(tag, out var value))
            return value;
        return fallback;
    }

    private void UpdateIdleControls()
    {
        if (IdleThresholdRow is null || IdleThresholdBox is null)
            return;
        var enabled = IdlePauseCheck.IsChecked == true;
        IdleThresholdBox.IsEnabled = enabled;
        IdleThresholdRow.Opacity = enabled ? 1 : 0.48;
    }

    private void WorkReminderCheck_Changed(object sender, RoutedEventArgs e) => UpdateReminderControls();

    private void UpdateReminderControls()
    {
        if (ReminderOptionsRow is null || ReminderIntervalBox is null || ReminderSnoozeBox is null)
            return;
        var enabled = WorkReminderCheck.IsChecked == true;
        ReminderIntervalBox.IsEnabled = enabled;
        ReminderSnoozeBox.IsEnabled = enabled;
        ReminderOptionsRow.Opacity = enabled ? 1 : 0.48;
    }

    private void PreviewReminder_Click(object sender, RoutedEventArgs e)
    {
        _app.PreviewReminder(
            ReadOption(ReminderIntervalBox, 60),
            ReadOption(ReminderSnoozeBox, 10));
    }

    private void Save_Click(object sender, RoutedEventArgs e)
    {
        var threshold = AppSettings.DefaultIdleThresholdMinutes;
        if (IdleThresholdBox.SelectedItem is ComboBoxItem { Tag: string tag } &&
            int.TryParse(tag, out var parsed))
        {
            threshold = parsed;
        }

        var updated = _app.Settings.Clone();
        updated.IdlePauseEnabled = IdlePauseCheck.IsChecked == true;
        updated.IdleThresholdMinutes = threshold;
        updated.MinimizeToTrayOnClose = MinimizeToTrayCheck.IsChecked == true;
        updated.WorkReminderEnabled = WorkReminderCheck.IsChecked == true;
        updated.WorkReminderIntervalMinutes = ReadOption(ReminderIntervalBox, 60);
        updated.WorkReminderSnoozeMinutes = ReadOption(ReminderSnoozeBox, 10);

        if (!_app.TryApplySettings(updated, StartWithWindowsCheck.IsChecked == true, out var error))
        {
            MessageBox.Show(
                this,
                error ?? "设置未能保存，请重试。",
                "设置未保存",
                MessageBoxButton.OK,
                MessageBoxImage.Warning);
            return;
        }

        DialogResult = true;
    }

    private void OpenDataFolder_Click(object sender, RoutedEventArgs e)
    {
        try
        {
            _app.OpenDataFolder();
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                this,
                $"无法打开数据文件夹：{ex.Message}",
                "打开失败",
                MessageBoxButton.OK,
                MessageBoxImage.Warning);
        }
    }
}
