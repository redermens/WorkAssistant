using System.ComponentModel;
using System.Windows;
using System.Windows.Controls;
using WorkAssistant.App.ViewModels;

namespace WorkAssistant.App;

public partial class MainWindow : Window
{
    private readonly App _app;
    private bool _ready;

    public MainWindow(App app)
    {
        _app = app;
        InitializeComponent();

        ViewModel = new DashboardViewModel(app.Calendar);
        DataContext = ViewModel;

        // Keep the window inside the usable desktop on smaller displays.
        var workArea = SystemParameters.WorkArea;
        MaxWidth = Math.Max(MinWidth, workArea.Width - 12);
        MaxHeight = Math.Max(MinHeight, workArea.Height - 12);
        Width = Math.Min(Width, MaxWidth);
        Height = Math.Min(Height, MaxHeight);

        PlansView.Initialize(app);
        ReportsView.Initialize(app);
        _ready = true;
        SwitchPage("overview");
    }

    public DashboardViewModel ViewModel { get; }

    public void UpdateDashboard(DashboardData data) => ViewModel.Refresh(data);

    private void Settings_Click(object sender, RoutedEventArgs e) => _app.OpenSettings(this);

    private void AgentSettings_Click(object sender, RoutedEventArgs e) => _app.OpenAgentSettings(this);

    private void Nav_Checked(object sender, RoutedEventArgs e)
    {
        if (!_ready || sender is not RadioButton { Tag: string page })
            return;
        SwitchPage(page);
    }

    private void SwitchPage(string page)
    {
        OverviewScroll.Visibility = page == "overview" ? Visibility.Visible : Visibility.Collapsed;
        PlansView.Visibility = page == "plans" ? Visibility.Visible : Visibility.Collapsed;
        ReportsView.Visibility = page == "reports" ? Visibility.Visible : Visibility.Collapsed;

        if (page == "plans")
            PlansView.OnActivated();
        else if (page == "reports")
            ReportsView.OnActivated();
    }

    private void Pause_Click(object sender, RoutedEventArgs e) => _app.TogglePause();

    private void Minimize_Click(object sender, RoutedEventArgs e) =>
        WindowState = WindowState.Minimized;

    private void Close_Click(object sender, RoutedEventArgs e) => Close();

    protected override void OnClosing(CancelEventArgs e)
    {
        base.OnClosing(e);
        if (e.Cancel || _app.IsExiting)
            return;

        if (_app.Settings.MinimizeToTrayOnClose)
        {
            e.Cancel = true;
            Hide();
            _app.OnWindowHiddenToTray();
        }
        else
        {
            e.Cancel = true;
            _app.ExitApplication();
        }
    }
}
