using System.Collections.ObjectModel;
using System.Windows;
using System.Windows.Controls;
using WorkAssistant.App.ViewModels;
using WorkAssistant.Core;

namespace WorkAssistant.App.Views;

public partial class PlansPage : UserControl
{
    private App? _app;
    private bool _initialized;
    private DateOnly _today;
    private DateOnly _selectedDate;
    private DateTime _monthStart;

    public PlansPage()
    {
        InitializeComponent();
        DataContext = this;
    }

    public ObservableCollection<CalendarDayViewModel> Days { get; } = new();
    public ObservableCollection<PlanCardViewModel> SelectedPlans { get; } = new();

    public void Initialize(App app)
    {
        _app = app;
        var local = app.Calendar.ToLocal(DateTimeOffset.UtcNow);
        _today = DateOnly.FromDateTime(local.DateTime);
        _selectedDate = _today;
        _monthStart = new DateTime(_today.Year, _today.Month, 1);
        _initialized = true;
        RefreshView();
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

        var local = _app.Calendar.ToLocal(DateTimeOffset.UtcNow);
        var newToday = DateOnly.FromDateTime(local.DateTime);
        if (newToday != _today && _selectedDate == _today && _monthStart.Year == _today.Year && _monthStart.Month == _today.Month)
        {
            _selectedDate = newToday;
            _monthStart = new DateTime(newToday.Year, newToday.Month, 1);
        }
        _today = newToday;
        RefreshView();
    }

    private void RefreshView()
    {
        if (_app is null)
            return;

        var plans = _app.GetPlansSnapshot();
        var byDate = plans
            .GroupBy(p => DateOnly.FromDateTime(_app.Calendar.ToLocal(p.StartAt).DateTime))
            .ToDictionary(g => g.Key, g => g.ToList());

        var first = new DateOnly(_monthStart.Year, _monthStart.Month, 1);
        var offset = ((int)first.DayOfWeek + 6) % 7;
        var gridStart = first.AddDays(-offset);
        Days.Clear();

        for (var i = 0; i < 42; i++)
        {
            var date = gridStart.AddDays(i);
            var dayPlans = byDate.TryGetValue(date, out var found) ? found : new List<WorkPlan>();
            var chipPlans = dayPlans
                .OrderBy(p => p.Status == WorkPlanStatus.Completed ? 1 : p.Status == WorkPlanStatus.Cancelled ? 2 : 0)
                .ThenByDescending(p => p.Urgency)
                .ThenBy(p => p.StartAt)
                .Take(2)
                .Select(p => new PlanChipViewModel(p))
                .ToList();
            Days.Add(new CalendarDayViewModel(
                date,
                isCurrentMonth: date.Year == first.Year && date.Month == first.Month,
                isToday: date == _today,
                isSelected: date == _selectedDate,
                chips: chipPlans,
                totalPlans: dayPlans.Count));
        }

        var selectedPlans = (byDate.TryGetValue(_selectedDate, out var plansForDay) ? plansForDay : new List<WorkPlan>())
            .OrderBy(p => p.StartAt)
            .ToList();
        SelectedPlans.Clear();
        foreach (var plan in selectedPlans)
            SelectedPlans.Add(new PlanCardViewModel(plan, DateTimeOffset.UtcNow, _app.Calendar.TimeZone));

        MonthText.Text = $"{first.Year} 年 {first.Month} 月";
        SelectedDateText.Text = $"{_selectedDate.Month}月{_selectedDate.Day}日 · {DashboardViewModel.WeekdayName(_selectedDate)}";
        SelectedCountText.Text = $"{SelectedPlans.Count} 项计划";
        EmptyState.Visibility = SelectedPlans.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
        PlanList.Visibility = SelectedPlans.Count == 0 ? Visibility.Collapsed : Visibility.Visible;
        ThisMonthButton.Visibility = _monthStart.Year == _today.Year && _monthStart.Month == _today.Month
            ? Visibility.Collapsed
            : Visibility.Visible;
    }

    private void SelectMonth(DateTime month, bool selectTodayIfCurrent)
    {
        _monthStart = new DateTime(month.Year, month.Month, 1);
        _selectedDate = selectTodayIfCurrent && _today.Year == month.Year && _today.Month == month.Month
            ? _today
            : new DateOnly(month.Year, month.Month, 1);
        RefreshView();
    }

    private void PreviousMonth_Click(object sender, RoutedEventArgs e) =>
        SelectMonth(_monthStart.AddMonths(-1), selectTodayIfCurrent: false);

    private void NextMonth_Click(object sender, RoutedEventArgs e) =>
        SelectMonth(_monthStart.AddMonths(1), selectTodayIfCurrent: true);

    private void ThisMonth_Click(object sender, RoutedEventArgs e)
    {
        var local = _app!.Calendar.ToLocal(DateTimeOffset.UtcNow);
        _today = DateOnly.FromDateTime(local.DateTime);
        _selectedDate = _today;
        _monthStart = new DateTime(_today.Year, _today.Month, 1);
        RefreshView();
    }

    private void CalendarDay_Click(object sender, RoutedEventArgs e)
    {
        if (sender is not Button { Tag: DateOnly date })
            return;

        _selectedDate = date;
        if (date.Year != _monthStart.Year || date.Month != _monthStart.Month)
            _monthStart = new DateTime(date.Year, date.Month, 1);
        RefreshView();
    }

    private void NewPlan_Click(object sender, RoutedEventArgs e)
    {
        if (_app is null || Window.GetWindow(this) is not { } owner)
            return;

        var dialog = new PlanEditorWindow(_app, null, _selectedDate) { Owner = owner };
        if (dialog.ShowDialog() == true && dialog.ResultPlan is { } plan)
            SaveAndFocus(plan);
    }

    private void EditPlan_Click(object sender, RoutedEventArgs e)
    {
        if (_app is null || sender is not Button { Tag: Guid id } || Window.GetWindow(this) is not { } owner)
            return;
        var existing = _app.FindPlan(id);
        if (existing is null)
        {
            RefreshView();
            return;
        }

        var dialog = new PlanEditorWindow(_app, existing, _selectedDate) { Owner = owner };
        if (dialog.ShowDialog() == true && dialog.ResultPlan is { } plan)
            SaveAndFocus(plan);
    }

    private void SaveAndFocus(WorkPlan plan)
    {
        if (_app is null)
            return;
        try
        {
            _app.SavePlan(plan);
            var localDate = DateOnly.FromDateTime(_app.Calendar.ToLocal(plan.StartAt).DateTime);
            _selectedDate = localDate;
            _monthStart = new DateTime(localDate.Year, localDate.Month, 1);
            RefreshView();
        }
        catch (Exception ex)
        {
            ShowError(ex, "无法保存工作计划");
        }
    }

    private void DeletePlan_Click(object sender, RoutedEventArgs e)
    {
        if (_app is null || sender is not Button { Tag: Guid id })
            return;
        var plan = _app.FindPlan(id);
        if (plan is null)
        {
            RefreshView();
            return;
        }

        var answer = ShowMessage(
            $"确定删除工作计划“{plan.Title}”吗？\n\n删除后无法恢复；已经生成的总结报告不会自动改变。",
            "删除工作计划",
            MessageBoxButton.YesNo,
            MessageBoxImage.Warning,
            MessageBoxResult.No);
        if (answer != MessageBoxResult.Yes)
            return;

        try
        {
            _app.DeletePlan(id);
            RefreshView();
        }
        catch (Exception ex)
        {
            ShowError(ex, "无法删除工作计划");
        }
    }

    private void ToggleComplete_Click(object sender, RoutedEventArgs e)
    {
        if (_app is null || sender is not Button { Tag: Guid id })
            return;
        var plan = _app.FindPlan(id);
        if (plan is null)
        {
            RefreshView();
            return;
        }

        try
        {
            _app.SetPlanCompleted(id, plan.Status != WorkPlanStatus.Completed, DateTimeOffset.UtcNow);
            RefreshView();
        }
        catch (Exception ex)
        {
            ShowError(ex, "无法更新计划状态");
        }
    }

    private void ShowError(Exception ex, string title)
    {
        ShowMessage(
            $"操作没有完成：{ex.Message}",
            title,
            MessageBoxButton.OK,
            MessageBoxImage.Warning,
            MessageBoxResult.OK);
    }

    private MessageBoxResult ShowMessage(
        string message,
        string title,
        MessageBoxButton buttons,
        MessageBoxImage image,
        MessageBoxResult defaultResult)
    {
        var owner = Window.GetWindow(this);
        return owner is null
            ? MessageBox.Show(message, title, buttons, image, defaultResult)
            : MessageBox.Show(owner, message, title, buttons, image, defaultResult);
    }
}
