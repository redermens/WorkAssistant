using System.Windows;

namespace WorkAssistant.App;

public partial class ReminderWindow : Window
{
    private readonly Action<bool>? _onCompleted;
    private bool _handled;

    public ReminderWindow(int workedMinutes, int snoozeMinutes, Action<bool>? onCompleted = null)
    {
        InitializeComponent();
        _onCompleted = onCompleted;
        WorkedText.Text = $"你已经连续工作 {workedMinutes} 分钟";
        SnoozeButton.Content = $"稍后提醒（{snoozeMinutes} 分钟）";
        Loaded += (_, _) =>
        {
            Activate();
            Focus();
        };
    }

    private void Snooze_Click(object sender, RoutedEventArgs e) => Complete(snooze: true);

    private void Dismiss_Click(object sender, RoutedEventArgs e) => Complete(snooze: false);

    private void Complete(bool snooze)
    {
        if (_handled)
            return;
        _handled = true;
        _onCompleted?.Invoke(snooze);
        Close();
    }

    protected override void OnClosed(EventArgs e)
    {
        if (!_handled)
        {
            _handled = true;
            _onCompleted?.Invoke(false);
        }
        base.OnClosed(e);
    }
}
