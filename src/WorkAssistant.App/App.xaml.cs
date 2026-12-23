using System.IO;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Threading;
using Microsoft.Win32;
using WorkAssistant.App.Services;
using WorkAssistant.App.ViewModels;
using WorkAssistant.Core;

namespace WorkAssistant.App;

public partial class App : Application
{
    private const string MutexName = @"Local\WorkAssistant.SingleInstance";
    private const string ShowEventName = @"Local\WorkAssistant.ShowWindow";

    private Mutex? _instanceMutex;
    private EventWaitHandle? _showEvent;
    private Thread? _showListener;
    private TrayService? _tray;
    private MainWindow? _window;
    private DispatcherTimer? _timer;

    private WorkTracker? _tracker;
    private WorkDataStore? _dataStore;
    private SettingsStore? _settingsStore;
    private PlanStore? _planStore;
    private ReportStore? _reportStore;
    private ReportFormatStore? _reportFormatStore;
    private AgentSettingsStore? _agentSettingsStore;
    private AgentProcessRunner? _agentRunner;
    private WorkReminderController? _reminder;
    private ReminderWindow? _reminderWindow;
    private WorkdayCalendar? _calendar;
    private ActivityMonitor? _monitor;
    private List<WorkPlan> _plans = new();
    private List<ReportRecord> _reports = new();
    private AgentSettings _agentSettings = new();
    private ReportFormatSettings _reportFormatSettings = new();
    private bool _usedPortableDataDirectory;

    private volatile AppSettings _settings = new();
    private volatile bool _manualPaused;
    private volatile bool _isExiting;

    private DateTimeOffset _lastSaveAttemptUtc;
    private DateTimeOffset _lastReminderTickUtc;
    private string? _lastTrayKey;
    private bool _systemEventsSubscribed;

    public AppSettings Settings => _settings;
    public bool IsExiting => _isExiting;
    public string DataDirectory { get; private set; } = string.Empty;
    public WorkdayCalendar Calendar =>
        _calendar ?? throw new InvalidOperationException("The calendar has not been initialized.");
    public ReportFormatSettings ReportFormatSettings => _reportFormatSettings;
    public AgentSettings AgentSettings => _agentSettings;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        // WPF's Direct3D render channel can fail with UCEERR_RENDERTHREADFAILURE
        // on some remote/virtualized desktops and under GPU contention. This UI is
        // lightweight, so software rendering is the safer default for a background
        // time tracker that must keep running unattended.
        System.Windows.Media.RenderOptions.ProcessRenderMode = RenderMode.SoftwareOnly;
        DispatcherUnhandledException += (_, args) =>
            AppLog.Error(args.Exception, "UI 线程未处理异常");
        AppDomain.CurrentDomain.UnhandledException += (_, args) =>
            AppLog.Error(
                args.ExceptionObject as Exception ?? new Exception("未知未处理异常。"),
                "CLR 未处理异常");

        var startMinimized = e.Args.Any(
            a => string.Equals(a, "--minimized", StringComparison.OrdinalIgnoreCase));

        if (!AcquireSingleInstance(startMinimized))
        {
            Shutdown(0);
            return;
        }

        try
        {
            DataDirectory = ResolveDataDirectory();
            AppLog.Configure(DataDirectory);
            InitializeCore();
        }
        catch (Exception ex)
        {
            AppLog.Error(ex, "工作助手启动失败");
            MessageBox.Show(
                $"工作助手无法启动：{ex.Message}",
                "启动失败",
                MessageBoxButton.OK,
                MessageBoxImage.Error);
            CleanupResources();
            Shutdown(1);
            return;
        }

        if (!startMinimized || _tray is null)
            ShowMainWindow();
    }

    protected override void OnSessionEnding(SessionEndingCancelEventArgs e)
    {
        // WPF raises this for Windows logoff/shutdown before the process exits.
        TryFlush("系统注销或关机前保存");
        base.OnSessionEnding(e);
    }

    protected override void OnExit(ExitEventArgs e)
    {
        CleanupResources();
        base.OnExit(e);
    }

    private string ResolveDataDirectory()
    {
        var overridden = Environment.GetEnvironmentVariable("WORK_ASSISTANT_DATA_DIR");
        if (!string.IsNullOrWhiteSpace(overridden))
            return Path.GetFullPath(overridden);

        var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if (!string.IsNullOrWhiteSpace(localAppData))
        {
            var preferred = Path.Combine(localAppData, "WorkAssistant");
            try
            {
                Directory.CreateDirectory(preferred);
                _usedPortableDataDirectory = false;
                return preferred;
            }
            catch (UnauthorizedAccessException)
            {
                // Restricted or portable environments may not allow writes under
                // LocalAppData. Fall back to a data folder beside the executable.
            }
            catch (IOException)
            {
            }
        }

        _usedPortableDataDirectory = true;
        return Path.Combine(AppContext.BaseDirectory, "data");
    }

    private bool AcquireSingleInstance(bool startMinimized)
    {
        try
        {
            var mutex = new Mutex(initiallyOwned: true, MutexName, out var createdNew);
            if (!createdNew)
            {
                mutex.Dispose();
                if (!startMinimized)
                {
                    try
                    {
                        using var showEvent = EventWaitHandle.OpenExisting(ShowEventName);
                        showEvent.Set();
                    }
                    catch (WaitHandleCannotBeOpenedException)
                    {
                        // The first instance is still starting or shutting down.
                    }
                }
                return false;
            }

            _instanceMutex = mutex;
            _showEvent = new EventWaitHandle(
                initialState: false,
                EventResetMode.AutoReset,
                ShowEventName);
            _showListener = new Thread(ShowListenerLoop)
            {
                IsBackground = true,
                Name = "WorkAssistant show-window listener",
            };
            _showListener.Start();
            return true;
        }
        catch (Exception ex)
        {
            DataDirectory = ResolveDataDirectory();
            AppLog.Configure(DataDirectory);
            AppLog.Error(ex, "初始化单实例控制失败");
            MessageBox.Show(
                $"无法启动工作助手：{ex.Message}",
                "启动失败",
                MessageBoxButton.OK,
                MessageBoxImage.Error);
            return false;
        }
    }

    private void ShowListenerLoop()
    {
        var showEvent = _showEvent;
        if (showEvent is null)
            return;

        while (!_isExiting)
        {
            try
            {
                if (!showEvent.WaitOne())
                    return;
            }
            catch (ObjectDisposedException)
            {
                return;
            }

            if (_isExiting)
                return;

            try
            {
                Dispatcher.BeginInvoke(new Action(ShowMainWindow));
            }
            catch (InvalidOperationException)
            {
                return;
            }
        }
    }

    private void InitializeCore()
    {
        Directory.CreateDirectory(DataDirectory);

        _dataStore = new WorkDataStore(Path.Combine(DataDirectory, "work-data.json"));
        var data = _dataStore.Load();
        if (!string.IsNullOrEmpty(_dataStore.LastLoadError))
            AppLog.Warn(_dataStore.LastLoadError);

        _settingsStore = new SettingsStore(Path.Combine(DataDirectory, "settings.json"));
        var loadedSettings = _settingsStore.Load();
        if (!string.IsNullOrEmpty(_settingsStore.LastLoadError))
            AppLog.Warn(_settingsStore.LastLoadError);
        loadedSettings.Normalize();
        _settings = loadedSettings;

        _planStore = new PlanStore(Path.Combine(DataDirectory, "plans.json"));
        var planDocument = _planStore.Load();
        if (!string.IsNullOrEmpty(_planStore.LastLoadError))
            AppLog.Warn(_planStore.LastLoadError);
        _plans = planDocument.Plans;

        _reportStore = new ReportStore(Path.Combine(DataDirectory, "reports.json"));
        var reportDocument = _reportStore.Load();
        if (!string.IsNullOrEmpty(_reportStore.LastLoadError))
            AppLog.Warn(_reportStore.LastLoadError);
        _reports = reportDocument.Reports;

        _reportFormatStore = new ReportFormatStore(Path.Combine(DataDirectory, "report-format.json"));
        _reportFormatSettings = _reportFormatStore.Load();
        if (!string.IsNullOrEmpty(_reportFormatStore.LastLoadError))
            AppLog.Warn(_reportFormatStore.LastLoadError);

        _agentSettingsStore = new AgentSettingsStore(Path.Combine(DataDirectory, "agents.json"));
        _agentSettings = _agentSettingsStore.Load();
        if (!string.IsNullOrEmpty(_agentSettingsStore.LastLoadError))
            AppLog.Warn(_agentSettingsStore.LastLoadError);
        _agentSettings.Normalize();

        IReadOnlyDictionary<string, string>? agentEnvironment = null;
        if (_usedPortableDataDirectory)
        {
            // In restricted/portable environments the child CLIs often cannot
            // write their default ~/.local/share state either. Redirect their
            // XDG state next to the app's data while leaving normal installs alone.
            var stateRoot = Path.Combine(DataDirectory, "agent-state", "opencode");
            agentEnvironment = new Dictionary<string, string>
            {
                ["XDG_DATA_HOME"] = Path.Combine(stateRoot, "data"),
                ["XDG_CACHE_HOME"] = Path.Combine(stateRoot, "cache"),
                ["XDG_STATE_HOME"] = Path.Combine(stateRoot, "state"),
            };
        }
        _agentRunner = new AgentProcessRunner(Path.Combine(DataDirectory, "agent-runs"), agentEnvironment);

        _calendar = new WorkdayCalendar(TimeZoneInfo.Local);
        _tracker = new WorkTracker(
            new SystemTrackerClock(),
            _calendar,
            _dataStore,
            data);
        _monitor = new ActivityMonitor();
        _reminder = new WorkReminderController(
            loadedSettings.WorkReminderEnabled,
            loadedSettings.WorkReminderIntervalMinutes,
            loadedSettings.WorkReminderSnoozeMinutes);
        _lastReminderTickUtc = DateTimeOffset.UtcNow;

        SystemEvents.SessionSwitch += OnSessionSwitch;
        SystemEvents.PowerModeChanged += OnPowerModeChanged;
        _systemEventsSubscribed = true;

        try
        {
            _tray = new TrayService();
            _tray.OpenRequested += () => DispatchToUi(ShowMainWindow);
            _tray.TogglePauseRequested += () => DispatchToUi(TogglePause);
            _tray.ExitRequested += () => DispatchToUi(ExitApplication);
        }
        catch (Exception ex)
        {
            _tray = null;
            AppLog.Error(ex, "无法创建系统托盘图标，将继续以普通窗口运行");
        }

        _window = new MainWindow(this);

        // Establish the initial activity sample before starting the heartbeat.
        _tracker.Observe(ComputeComputerActive());
        _lastSaveAttemptUtc = DateTimeOffset.UtcNow;

        _timer = new DispatcherTimer(DispatcherPriority.Normal)
        {
            Interval = TimeSpan.FromMilliseconds(250),
        };
        _timer.Tick += OnTimerTick;
        _timer.Start();
        RefreshUi();
    }

    private void DispatchToUi(Action action)
    {
        if (_isExiting)
            return;
        try
        {
            Dispatcher.BeginInvoke(action);
        }
        catch (InvalidOperationException)
        {
        }
    }

    public void ShowMainWindow()
    {
        if (_window is null)
            return;
        if (!_window.IsVisible)
            _window.Show();
        if (_window.WindowState == WindowState.Minimized)
            _window.WindowState = WindowState.Normal;
        _window.Activate();
        _window.Focus();
        RefreshUi();
    }

    public void OpenSettings(Window owner)
    {
        var dialog = new SettingsWindow(this) { Owner = owner };
        dialog.ShowDialog();
    }

    public void OpenReportFormat(Window owner)
    {
        var dialog = new ReportFormatWindow(this) { Owner = owner };
        dialog.ShowDialog();
    }

    public void OpenAgentSettings(Window owner)
    {
        var dialog = new AgentSettingsWindow(this) { Owner = owner };
        dialog.ShowDialog();
    }

    public IReadOnlyList<WorkPlan> GetPlansSnapshot() => _plans.Select(p => p.Clone()).ToList();

    public WorkPlan? FindPlan(Guid id) => _plans.FirstOrDefault(p => p.Id == id)?.Clone();

    public void SavePlan(WorkPlan plan)
    {
        if (_planStore is null)
            throw new InvalidOperationException("计划存储尚未初始化。");
        var prepared = plan.Clone();
        prepared.Normalize();
        if (prepared.Title.Length == 0)
            throw new InvalidOperationException("计划名称不能为空。");
        if (prepared.DeadlineAt < prepared.StartAt)
            throw new InvalidOperationException("截止时间不能早于开始时间。");

        var before = _plans.Select(p => p.Clone()).ToList();
        var index = _plans.FindIndex(p => p.Id == prepared.Id);
        if (index >= 0)
            _plans[index] = prepared;
        else
            _plans.Add(prepared);

        try
        {
            _planStore.Save(new PlanDocument { Plans = _plans });
        }
        catch
        {
            _plans = before;
            throw;
        }
    }

    public void DeletePlan(Guid id)
    {
        if (_planStore is null)
            throw new InvalidOperationException("计划存储尚未初始化。");
        var before = _plans.Select(p => p.Clone()).ToList();
        if (_plans.RemoveAll(p => p.Id == id) == 0)
            return;
        try
        {
            _planStore.Save(new PlanDocument { Plans = _plans });
        }
        catch
        {
            _plans = before;
            throw;
        }
    }

    public void SetPlanCompleted(Guid id, bool completed, DateTimeOffset nowUtc)
    {
        if (_planStore is null)
            throw new InvalidOperationException("计划存储尚未初始化。");
        var index = _plans.FindIndex(p => p.Id == id);
        if (index < 0)
            return;
        var before = _plans.Select(p => p.Clone()).ToList();
        var plan = _plans[index].Clone();
        plan.Status = completed ? WorkPlanStatus.Completed : WorkPlanStatus.Open;
        plan.CompletedAt = completed ? nowUtc : null;
        plan.UpdatedAt = nowUtc;
        plan.Normalize();
        _plans[index] = plan;
        try
        {
            _planStore.Save(new PlanDocument { Plans = _plans });
        }
        catch
        {
            _plans = before;
            throw;
        }
    }

    public ReportRecord? FindReport(string key) => _reports.FirstOrDefault(r => r.Id == key);

    public List<AgentProfile> GetEnabledAgentsSnapshot() =>
        _agentSettings.Profiles
            .Where(p => p.Enabled && !string.IsNullOrWhiteSpace(p.Command))
            .Select(p => p.Clone())
            .ToList();

    public bool TryApplyReportFormat(ReportFormatSettings updated, out string? error)
    {
        error = null;
        var prepared = updated.Clone();
        prepared.Normalize();
        if (prepared.Preset == ReportFormatPreset.Custom && prepared.CustomInstruction.Length == 0)
        {
            error = "自定义格式需要填写格式要求。";
            return false;
        }
        try
        {
            (_reportFormatStore ?? throw new InvalidOperationException("报告格式存储尚未初始化。")).Save(prepared);
        }
        catch (Exception ex)
        {
            AppLog.Error(ex, "保存报告格式失败");
            error = $"无法保存报告格式：{ex.Message}";
            return false;
        }
        _reportFormatSettings = prepared;
        return true;
    }

    public bool TryApplyAgentSettings(AgentSettings updated, out string? error)
    {
        error = null;
        var prepared = new AgentSettings
        {
            DefaultAgentId = updated.DefaultAgentId,
            Profiles = updated.Profiles.Select(p => p.Clone()).ToList(),
        };
        prepared.Normalize();
        var defaultProfile = prepared.Profiles.FirstOrDefault(p =>
            string.Equals(p.Id, prepared.DefaultAgentId, StringComparison.OrdinalIgnoreCase));
        if (defaultProfile is null || !defaultProfile.Enabled || defaultProfile.Command.Length == 0)
        {
            error = "默认 Agent 必须处于启用状态并且填写了命令。";
            return false;
        }
        if (prepared.Profiles.Any(p => p.Enabled && p.Command.Length == 0))
        {
            error = "已启用的 Agent 必须填写命令，或将其关闭。";
            return false;
        }
        try
        {
            (_agentSettingsStore ?? throw new InvalidOperationException("Agent 设置存储尚未初始化。")).Save(prepared);
        }
        catch (Exception ex)
        {
            AppLog.Error(ex, "保存 Agent 设置失败");
            error = $"无法保存 Agent 设置：{ex.Message}";
            return false;
        }
        _agentSettings = prepared;
        return true;
    }

    public Task<AgentRunResult> TestAgentAsync(AgentProfile profile)
    {
        var runner = _agentRunner ?? throw new InvalidOperationException("Agent 运行器尚未初始化。");
        var testProfile = profile.Clone();
        testProfile.Normalize();
        const string testPrompt = "这是一次连接测试。请只回复：连接成功";
        return runner.RunAsync(testProfile, testPrompt, "连接测试", CancellationToken.None);
    }

    public async Task<(ReportRecord? Report, string? Error)> GenerateReportAsync(
        ReportPeriod period,
        string agentId,
        CancellationToken cancellationToken = default)
    {
        if (_tracker is null || _calendar is null || _agentRunner is null || _reportStore is null)
            return (null, "报告服务尚未初始化。");
        var agent = _agentSettings.Profiles.FirstOrDefault(p =>
            p.Enabled && !string.IsNullOrWhiteSpace(p.Command) &&
            string.Equals(p.Id, agentId, StringComparison.OrdinalIgnoreCase));
        if (agent is null)
            return (null, "选择的 Agent 未启用或没有配置命令，请到 Agent 设置检查。");

        var format = _reportFormatSettings.Clone();
        format.Normalize();
        var now = DateTimeOffset.UtcNow;
        var worked = CalculateWorkedDuration(period);
        var prompt = ReportPromptBuilder.Build(
            period,
            worked,
            _plans,
            _calendar.TimeZone,
            format,
            now);

        var run = await _agentRunner.RunAsync(
            agent.Clone(),
            prompt,
            $"{period.Label} {PlanMetadata.ReportLabel(period.Type)}",
            cancellationToken);
        if (!run.Success)
            return (null, run.Error);

        var record = new ReportRecord
        {
            Id = period.Key,
            PeriodType = period.Type,
            PeriodStartDate = period.StartDate,
            PeriodEndDateExclusive = period.EndDateExclusive,
            PeriodLabel = period.Label,
            PeriodRangeLabel = period.RangeLabel,
            PeriodStartUtc = period.StartUtc,
            PeriodEndUtc = period.EndUtc,
            Content = run.Output.Trim(),
            AgentId = agent.Id,
            AgentName = agent.Name,
            FormatName = format.FormatName,
            FormatPreset = format.Preset.ToString(),
            GeneratedAt = DateTimeOffset.UtcNow,
            WorkedSeconds = (long)worked.TotalSeconds,
        };

        var before = _reports.ToList();
        _reports.RemoveAll(r => r.Id == record.Id);
        _reports.Add(record);
        try
        {
            _reportStore.Save(new ReportDocument { Reports = _reports });
        }
        catch (Exception ex)
        {
            _reports = before;
            AppLog.Error(ex, "保存总结报告失败");
            return (null, $"Agent 已生成报告，但保存到本机失败：{ex.Message}");
        }
        return (record, null);
    }

    public TimeSpan CalculateWorkedDuration(ReportPeriod period)
    {
        if (_tracker is null || _calendar is null)
            return TimeSpan.Zero;
        var firstLocal = _calendar.ToLocal(period.StartUtc);
        var lastLocal = _calendar.ToLocal(period.EndUtc.AddTicks(-1));
        var firstDay = DateOnly.FromDateTime(firstLocal.DateTime).AddDays(-1);
        var lastDay = DateOnly.FromDateTime(lastLocal.DateTime);
        var ticks = 0L;
        for (var day = firstDay; day <= lastDay; day = day.AddDays(1))
        {
            var intervals = _tracker.GetIntervals(day);
            ticks += TimeInterval.TotalOverlap(intervals, period.StartUtc, period.EndUtc).Ticks;
        }
        return TimeSpan.FromTicks(ticks);
    }

    public bool IsAutoStartEnabled()
    {
        try
        {
            return AutoStartService.IsEnabled();
        }
        catch (Exception ex)
        {
            AppLog.Error(ex, "读取开机自启动设置失败");
            return false;
        }
    }

    public bool TryApplySettings(AppSettings updated, bool startWithWindows, out string? error)
    {
        error = null;
        updated = updated.Clone();
        updated.Normalize();

        var previousAutoStart = IsAutoStartEnabled();
        var autoStartChanged = previousAutoStart != startWithWindows;
        try
        {
            // Avoid touching the registry for unrelated settings changes. This
            // also lets the app run in managed environments where HKCU\...\Run
            // is locked down but auto-start is not being requested.
            if (autoStartChanged)
                AutoStartService.SetEnabled(startWithWindows);
        }
        catch (Exception ex)
        {
            AppLog.Error(ex, "更新开机自启动设置失败");
            error = $"无法更新开机自启动设置：{ex.Message}";
            return false;
        }

        try
        {
            (_settingsStore ?? throw new InvalidOperationException("设置存储尚未初始化。")).Save(updated);
        }
        catch (Exception ex)
        {
            AppLog.Error(ex, "保存设置失败");
            if (autoStartChanged)
            {
                try { AutoStartService.SetEnabled(previousAutoStart); }
                catch (Exception rollbackException) { AppLog.Error(rollbackException, "回滚开机自启动设置失败"); }
            }
            error = $"无法保存设置：{ex.Message}";
            return false;
        }

        var reminderChanged =
            _settings.WorkReminderEnabled != updated.WorkReminderEnabled ||
            _settings.WorkReminderIntervalMinutes != updated.WorkReminderIntervalMinutes ||
            _settings.WorkReminderSnoozeMinutes != updated.WorkReminderSnoozeMinutes;
        _settings = updated;
        if (reminderChanged)
        {
            _reminder?.Configure(
                updated.WorkReminderEnabled,
                updated.WorkReminderIntervalMinutes,
                updated.WorkReminderSnoozeMinutes);
            CloseReminderWindow();
        }
        try { _tracker?.Observe(ComputeComputerActive()); }
        catch (Exception ex) { AppLog.Error(ex, "应用新设置时采样失败"); }
        RefreshUi();
        return true;
    }

    public void OpenDataFolder() => WindowsShellService.OpenFolder(DataDirectory);

    public void TogglePause()
    {
        if (_isExiting || _tracker is null)
            return;

        _manualPaused = !_manualPaused;
        if (_manualPaused)
        {
            CloseReminderWindow();
            _reminder?.NotifyBreak();
        }
        try { _tracker.Observe(ComputeComputerActive()); }
        catch (Exception ex) { AppLog.Error(ex, "切换暂停状态时采样失败"); }

        _lastSaveAttemptUtc = DateTimeOffset.UtcNow;
        TryFlush(_manualPaused ? "手动暂停时保存" : "恢复计时时保存");
        RefreshUi();
    }

    public void OnWindowHiddenToTray()
    {
        if (!_settings.ShowTrayHintOnFirstClose)
            return;

        _settings.ShowTrayHintOnFirstClose = false;
        try
        {
            _settingsStore?.Save(_settings);
        }
        catch (Exception ex)
        {
            AppLog.Error(ex, "保存托盘提示状态失败");
        }
        _tray?.ShowCloseReminder();
    }

    public void ExitApplication()
    {
        if (_isExiting)
            return;

        _isExiting = true;
        _timer?.Stop();
        CloseReminderWindow();
        TryFlush("退出前保存");
        UnsubscribeSystemEvents();

        try { _window?.Close(); }
        catch (Exception ex) { AppLog.Error(ex, "关闭主窗口失败"); }

        Shutdown(0);
    }

    private void OnTimerTick(object? sender, EventArgs e)
    {
        if (_isExiting || _tracker is null)
            return;

        try
        {
            _tracker.Observe(ComputeComputerActive());

            var now = DateTimeOffset.UtcNow;
            UpdateReminder(now);
            if (_tracker.HasUnsavedChanges &&
                now - _lastSaveAttemptUtc >= TimeSpan.FromSeconds(10))
            {
                _lastSaveAttemptUtc = now;
                TryFlush("定时保存");
            }

            RefreshUi(now);
        }
        catch (Exception ex)
        {
            AppLog.Error(ex, "计时循环出现异常");
        }
    }

    private void UpdateReminder(DateTimeOffset now)
    {
        if (_reminder is null || _calendar is null)
            return;

        var elapsed = now - _lastReminderTickUtc;
        _lastReminderTickUtc = now;
        var effectiveElapsed = elapsed;
        if (elapsed < TimeSpan.Zero || elapsed > TimeSpan.FromSeconds(2))
        {
            // A large wall-clock gap means sleep, resume, or a suspended process:
            // treat it as a break instead of crediting that gap as working time.
            _reminder.NotifyBreak();
            effectiveElapsed = TimeSpan.Zero;
        }

        var inWindow = _calendar.GetWorkdayContaining(now) is not null;
        var result = _reminder.Tick(effectiveElapsed, now, inWindow, ComputeComputerActive());
        if (result == ReminderTickResult.ShowReminder)
            ShowWorkReminder();
    }

    private void ShowWorkReminder()
    {
        if (_reminderWindow is not null)
        {
            _reminderWindow.Activate();
            return;
        }
        if (!_settings.WorkReminderEnabled)
            return;

        var interval = _settings.WorkReminderIntervalMinutes;
        var snooze = _settings.WorkReminderSnoozeMinutes;
        var window = new ReminderWindow(
            interval,
            snooze,
            snoozed =>
            {
                _reminder?.NotifyPromptDismissed(snoozed, DateTimeOffset.UtcNow);
                _reminderWindow = null;
            });
        _reminderWindow = window;
        window.Closed += (_, _) =>
        {
            if (ReferenceEquals(_reminderWindow, window))
                _reminderWindow = null;
        };
        window.Show();
    }

    public void PreviewReminder(int workedMinutes, int snoozeMinutes)
    {
        var preview = new ReminderWindow(workedMinutes, snoozeMinutes);
        preview.Show();
    }

    private void CloseReminderWindow()
    {
        var window = _reminderWindow;
        if (window is null)
            return;
        _reminderWindow = null;
        try { window.Close(); }
        catch (Exception ex) { AppLog.Error(ex, "关闭休息提醒窗口失败"); }
    }

    private bool ComputeComputerActive()
    {
        if (_manualPaused)
            return false;

        var settings = _settings;
        var monitorAvailable = _monitor is not null;
        var isLocked = monitorAvailable ? _monitor!.IsLocked : true;
        var isIdle = monitorAvailable && _monitor!.IsIdle(settings.IdleThresholdMinutes);
        return TrackingPolicy.IsCountable(_manualPaused, settings, isLocked, isIdle);
    }

    private void RefreshUi(DateTimeOffset? nowOverride = null)
    {
        if (_tracker is null || _calendar is null || _window is null)
            return;

        var now = nowOverride ?? DateTimeOffset.UtcNow;
        var displayed = _calendar.GetDisplayedWorkday(now);
        var totals = new TimeSpan[7];
        for (var i = 0; i < 7; i++)
            totals[i] = _tracker.GetTotal(displayed.AddDays(i - 6));

        var settings = _settings;
        var isIdle = settings.IdlePauseEnabled &&
                     _monitor?.IsIdle(settings.IdleThresholdMinutes) == true;
        var data = new DashboardData(
            now,
            displayed,
            _calendar.GetWorkdayContaining(now),
            _tracker.GetTotal(displayed),
            totals,
            _manualPaused,
            _monitor?.IsLocked == true,
            isIdle,
            settings);

        _window.UpdateDashboard(data);

        var viewModel = _window.ViewModel;
        var trayKey = $"{viewModel.StatusText}|{_manualPaused}";
        if (_tray is not null && trayKey != _lastTrayKey)
        {
            _tray.UpdateStatus(viewModel.StatusText, _manualPaused);
            _lastTrayKey = trayKey;
        }
    }

    private void OnSessionSwitch(object sender, SessionSwitchEventArgs e)
    {
        bool? locked = e.Reason switch
        {
            SessionSwitchReason.SessionLock or
            SessionSwitchReason.ConsoleDisconnect or
            SessionSwitchReason.RemoteDisconnect or
            SessionSwitchReason.SessionLogoff => true,

            SessionSwitchReason.SessionUnlock or
            SessionSwitchReason.ConsoleConnect or
            SessionSwitchReason.RemoteConnect or
            SessionSwitchReason.SessionLogon => false,

            _ => null,
        };

        if (locked is null)
            return;

        _monitor?.SetLocked(locked.Value);
        try { _tracker?.Observe(ComputeComputerActive()); }
        catch (Exception ex) { AppLog.Error(ex, "会话切换时采样失败"); }
        DispatchToUi(() => RefreshUi());
    }

    private void OnPowerModeChanged(object sender, PowerModeChangedEventArgs e)
    {
        if (e.Mode == PowerModes.Suspend)
        {
            // Unbiased uptime already excludes sleep. Saving here additionally
            // minimizes data loss if the machine powers down unexpectedly.
            TryFlush("系统睡眠前保存");
        }
        else if (e.Mode == PowerModes.Resume)
        {
            DispatchToUi(() =>
            {
                try { _tracker?.Observe(ComputeComputerActive()); }
                catch (Exception ex) { AppLog.Error(ex, "系统唤醒后采样失败"); }
                RefreshUi();
            });
        }
    }

    private void TryFlush(string context)
    {
        if (_tracker is null)
            return;
        try
        {
            _tracker.Flush();
        }
        catch (Exception ex)
        {
            AppLog.Error(ex, context);
        }
    }

    private void UnsubscribeSystemEvents()
    {
        if (!_systemEventsSubscribed)
            return;
        _systemEventsSubscribed = false;
        SystemEvents.SessionSwitch -= OnSessionSwitch;
        SystemEvents.PowerModeChanged -= OnPowerModeChanged;
    }

    private void CleanupResources()
    {
        _timer?.Stop();
        if (_timer is not null)
        {
            _timer.Tick -= OnTimerTick;
            _timer = null;
        }

        if (!_isExiting)
            TryFlush("进程退出前保存");
        UnsubscribeSystemEvents();
        CloseReminderWindow();

        try { _tray?.Dispose(); }
        catch (Exception ex) { AppLog.Error(ex, "释放托盘图标失败"); }
        _tray = null;
        _window = null;

        try { _showEvent?.Set(); }
        catch (ObjectDisposedException) { }
        _showEvent?.Dispose();
        _showEvent = null;

        if (_instanceMutex is not null)
        {
            try { _instanceMutex.ReleaseMutex(); }
            catch (ApplicationException) { }
            _instanceMutex.Dispose();
            _instanceMutex = null;
        }
    }
}
