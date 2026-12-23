using System.Collections.ObjectModel;
using System.ComponentModel;
using System.Runtime.CompilerServices;
using System.Windows.Media;
using WorkAssistant.Core;

namespace WorkAssistant.App.ViewModels;

public sealed record DashboardData(
    DateTimeOffset NowUtc,
    DateOnly DisplayedWorkday,
    DateOnly? ActiveWorkday,
    TimeSpan DisplayedTotal,
    IReadOnlyList<TimeSpan> RecentTotals,
    bool ManualPaused,
    bool IsLocked,
    bool IsIdle,
    AppSettings Settings);

public sealed class DayBarViewModel : INotifyPropertyChanged
{
    private const double BarAreaHeight = 110;
    private string _durationText = "0m";
    private double _barHeight = 4;
    private string _accessibleText = string.Empty;

    public DayBarViewModel(DateOnly date, bool isCurrent)
    {
        Date = date;
        IsCurrent = isCurrent;
        DateText = $"{date.Month:00}/{date.Day:00}";
        WeekdayText = DashboardViewModel.WeekdayName(date);
    }

    public event PropertyChangedEventHandler? PropertyChanged;

    public DateOnly Date { get; }
    public bool IsCurrent { get; }
    public string WeekdayText { get; }
    public string DateText { get; }
    public string DurationText { get => _durationText; private set => Set(ref _durationText, value); }
    public double BarHeight { get => _barHeight; private set => Set(ref _barHeight, value); }
    public string AccessibleText { get => _accessibleText; private set => Set(ref _accessibleText, value); }
    public string TooltipText => AccessibleText;

    public void Update(TimeSpan duration, double maximumHours)
    {
        var hours = duration.TotalHours;
        var height = duration <= TimeSpan.Zero
            ? 4
            : Math.Max(8, Math.Round(Math.Min(1.0, hours / maximumHours) * BarAreaHeight, 1));

        BarHeight = height;
        DurationText = DurationFormatter.Short(duration);
        AccessibleText = $"{Date.Month}月{Date.Day}日 {WeekdayText}，{DurationFormatter.Long(duration)}";
    }

    private void Set<T>(ref T field, T value, [CallerMemberName] string? propertyName = null)
    {
        if (EqualityComparer<T>.Default.Equals(field, value))
            return;
        field = value;
        PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(propertyName));
    }
}

public sealed class DashboardViewModel : INotifyPropertyChanged
{
    private static readonly SolidColorBrush RunningBrush = Frozen(42, 157, 143);
    private static readonly SolidColorBrush RunningSoftBrush = Frozen(231, 244, 240);
    private static readonly SolidColorBrush PausedBrush = Frozen(190, 126, 46);
    private static readonly SolidColorBrush PausedSoftBrush = Frozen(252, 242, 226);
    private static readonly SolidColorBrush RestBrush = Frozen(97, 116, 133);
    private static readonly SolidColorBrush RestSoftBrush = Frozen(235, 240, 243);
    private static readonly SolidColorBrush RunningDarkBrush = Frozen(112, 214, 197);
    private static readonly SolidColorBrush PausedDarkBrush = Frozen(247, 190, 111);
    private static readonly SolidColorBrush RestDarkBrush = Frozen(174, 196, 194);

    private readonly WorkdayCalendar _calendar;
    private readonly ObservableCollection<DayBarViewModel> _days;
    private bool _initialized;

    private string _workdayDateText = string.Empty;
    private string _workdayRelativeLabel = "本工作日工作时长";
    private string _totalClock = "00:00:00";
    private string _statusText = "正在计时";
    private string _statusDetail = string.Empty;
    private Brush _statusBrush = RunningBrush;
    private Brush _statusBackgroundBrush = RunningSoftBrush;
    private Brush _sidebarStatusBrush = RunningDarkBrush;
    private string _sidebarStatusDetail = string.Empty;
    private string _pauseButtonText = "暂停计时";
    private string _pauseButtonGlyph = "\uE769";
    private double _windowProgress;
    private string _windowProgressText = string.Empty;
    private string _policyText = "电脑运行即计时";
    private string _sevenDayTotalText = "0 分钟";
    private string _sevenDayAverageText = "0 分钟";
    private string _bestDayText = "0 分钟";
    private string _bestDayDetail = "暂无记录";
    private string _sevenDayRangeText = string.Empty;

    public DashboardViewModel(WorkdayCalendar calendar)
    {
        _calendar = calendar;
        _days = new ObservableCollection<DayBarViewModel>();
    }

    public event PropertyChangedEventHandler? PropertyChanged;

    public ObservableCollection<DayBarViewModel> Days => _days;
    public string WorkdayDateText { get => _workdayDateText; private set => Set(ref _workdayDateText, value); }
    public string WorkdayRelativeLabel { get => _workdayRelativeLabel; private set => Set(ref _workdayRelativeLabel, value); }
    public string TotalClock { get => _totalClock; private set => Set(ref _totalClock, value); }
    public string StatusText { get => _statusText; private set => Set(ref _statusText, value); }
    public string StatusDetail { get => _statusDetail; private set => Set(ref _statusDetail, value); }
    public Brush StatusBrush { get => _statusBrush; private set => Set(ref _statusBrush, value); }
    public Brush StatusBackgroundBrush { get => _statusBackgroundBrush; private set => Set(ref _statusBackgroundBrush, value); }
    public Brush SidebarStatusBrush { get => _sidebarStatusBrush; private set => Set(ref _sidebarStatusBrush, value); }
    public string SidebarStatusDetail { get => _sidebarStatusDetail; private set => Set(ref _sidebarStatusDetail, value); }
    public string PauseButtonText { get => _pauseButtonText; private set => Set(ref _pauseButtonText, value); }
    public string PauseButtonGlyph { get => _pauseButtonGlyph; private set => Set(ref _pauseButtonGlyph, value); }
    public double WindowProgress { get => _windowProgress; private set => Set(ref _windowProgress, value); }
    public string WindowProgressText { get => _windowProgressText; private set => Set(ref _windowProgressText, value); }
    public string PolicyText { get => _policyText; private set => Set(ref _policyText, value); }
    public string SevenDayTotalText { get => _sevenDayTotalText; private set => Set(ref _sevenDayTotalText, value); }
    public string SevenDayAverageText { get => _sevenDayAverageText; private set => Set(ref _sevenDayAverageText, value); }
    public string BestDayText { get => _bestDayText; private set => Set(ref _bestDayText, value); }
    public string BestDayDetail { get => _bestDayDetail; private set => Set(ref _bestDayDetail, value); }
    public string SevenDayRangeText { get => _sevenDayRangeText; private set => Set(ref _sevenDayRangeText, value); }

    public void Refresh(DashboardData data)
    {
        var displayed = data.DisplayedWorkday;
        var totals = data.RecentTotals.Count == 7
            ? data.RecentTotals
            : Enumerable.Repeat(TimeSpan.Zero, 7).ToArray();

        WorkdayDateText = $"{displayed.Month}月{displayed.Day}日 · {WeekdayName(displayed)}";
        WorkdayRelativeLabel = data.ActiveWorkday is null ? "上一工作日工作时长" : "本工作日工作时长";
        TotalClock = DurationFormatter.Clock(data.DisplayedTotal);

        var idleMode = data.Settings.IdlePauseEnabled;
        PolicyText = idleMode ? "仅在使用电脑时计时" : "电脑运行即计时";
        PauseButtonText = data.ManualPaused ? "继续计时" : "暂停计时";
        PauseButtonGlyph = data.ManualPaused ? "\uE768" : "\uE769";

        if (data.ManualPaused)
        {
            SetStatus("已暂停", "手动暂停期间不会记录时长", PausedBrush, PausedSoftBrush, PausedDarkBrush);
            SidebarStatusDetail = "手动暂停，不会记录时长";
        }
        else if (data.ActiveWorkday is null)
        {
            SetStatus("休息时段", "02:00–06:00 暂停计时，06:00 自动开始", RestBrush, RestSoftBrush, RestDarkBrush);
            SidebarStatusDetail = "06:00 自动开始计时";
        }
        else if (idleMode && data.IsLocked)
        {
            SetStatus("屏幕已锁定", "“仅在使用电脑时计时”已开启", PausedBrush, PausedSoftBrush, PausedDarkBrush);
            SidebarStatusDetail = "锁屏期间已暂停计时";
        }
        else if (idleMode && data.IsIdle)
        {
            SetStatus(
                "暂时离开",
                $"键鼠空闲超过 {data.Settings.IdleThresholdMinutes} 分钟，计时已暂停",
                PausedBrush,
                PausedSoftBrush,
                PausedDarkBrush);
            SidebarStatusDetail = "键鼠空闲，计时已暂停";
        }
        else
        {
            var detail = idleMode
                ? "电脑唤醒、已解锁且有人操作"
                : "电脑处于唤醒运行状态";
            SetStatus("正在计时", detail, RunningBrush, RunningSoftBrush, RunningDarkBrush);
            SidebarStatusDetail = idleMode ? "仅在使用电脑时计时" : "电脑运行即计时";
        }

        var windowStart = _calendar.GetWindowStartUtc(displayed);
        var windowEnd = _calendar.GetWindowEndUtc(displayed);
        var windowLength = windowEnd - windowStart;
        var progress = windowLength > TimeSpan.Zero
            ? (data.NowUtc - windowStart) / windowLength
            : 0;
        WindowProgress = Math.Clamp(progress, 0, 1);
        var percent = (int)Math.Round(WindowProgress * 100);
        WindowProgressText = data.NowUtc < windowStart
            ? "尚未开始"
            : data.NowUtc >= windowEnd
                ? "本时段已结束"
                : $"已进行 {percent}%";

        var sumTicks = 0L;
        var bestIndex = 0;
        for (var i = 0; i < 7; i++)
        {
            sumTicks += totals[i].Ticks;
            if (totals[i] > totals[bestIndex])
                bestIndex = i;
        }

        var sum = TimeSpan.FromTicks(sumTicks);
        SevenDayTotalText = DurationFormatter.Long(sum);
        SevenDayAverageText = DurationFormatter.Long(TimeSpan.FromTicks(sumTicks / 7));
        SevenDayRangeText = $"{displayed.AddDays(-6).Month:00}/{displayed.AddDays(-6).Day:00} — {displayed.Month:00}/{displayed.Day:00}";
        if (totals[bestIndex] > TimeSpan.Zero)
        {
            var bestDate = displayed.AddDays(bestIndex - 6);
            BestDayText = DurationFormatter.Long(totals[bestIndex]);
            BestDayDetail = $"{bestDate.Month}月{bestDate.Day}日 · {WeekdayName(bestDate)}";
        }
        else
        {
            BestDayText = "0 分钟";
            BestDayDetail = "暂无记录";
        }

        if (!_initialized || _days.Count != 7 || _days[0].Date != displayed.AddDays(-6))
        {
            _days.Clear();
            for (var i = 0; i < 7; i++)
            {
                var date = displayed.AddDays(i - 6);
                _days.Add(new DayBarViewModel(date, isCurrent: i == 6));
            }
            _initialized = true;
        }

        var maximumHours = Math.Max(1.0, totals.Max(t => t.TotalHours));
        for (var i = 0; i < 7; i++)
            _days[i].Update(totals[i], maximumHours);
    }

    public static string WeekdayName(DateOnly day) => day.DayOfWeek switch
    {
        DayOfWeek.Monday => "周一",
        DayOfWeek.Tuesday => "周二",
        DayOfWeek.Wednesday => "周三",
        DayOfWeek.Thursday => "周四",
        DayOfWeek.Friday => "周五",
        DayOfWeek.Saturday => "周六",
        _ => "周日",
    };

    private void SetStatus(string text, string detail, Brush brush, Brush softBrush, Brush sidebarBrush)
    {
        StatusText = text;
        StatusDetail = detail;
        StatusBrush = brush;
        StatusBackgroundBrush = softBrush;
        SidebarStatusBrush = sidebarBrush;
    }

    private static SolidColorBrush Frozen(byte r, byte g, byte b)
    {
        var brush = new SolidColorBrush(Color.FromRgb(r, g, b));
        brush.Freeze();
        return brush;
    }

    private void Set<T>(ref T field, T value, [CallerMemberName] string? propertyName = null)
    {
        if (EqualityComparer<T>.Default.Equals(field, value))
            return;
        field = value;
        PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(propertyName));
    }
}
