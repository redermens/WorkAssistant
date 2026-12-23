using System.Text.Json;
using WorkAssistant.Core;

var tests = new List<(string Name, Action Run)>
{
    ("同一工作日内的连续心跳会累加", ConsecutiveHeartbeatsAccumulate),
    ("睡眠期间不增加工作时长", SleepGapIsExcluded),
    ("暂停期间不增加工作时长", InactiveGapIsExcluded),
    ("重开软件不会补算关闭期间的时间", ClosedApplicationDoesNotBackfill),
    ("相邻心跳的微小采样误差不会把区间切碎", TinyHeartbeatGapsAreBridged),
    ("平台时钟倒退时不会产生负数计时", BackwardClockDoesNotProduceNegativeTime),
    ("工作日窗口按 06:00 至次日 02:00 切分", CalendarBoundaries),
    ("跨午夜的时长归入开始计时的那个工作日", AfterMidnightBelongsToStartingWorkday),
    ("窗口外的 02:00–06:00 不计入任何工作日", BreakHoursAreIgnored),
    ("显示用工作日与所属窗口一致", DisplayedWorkdayRules),
    ("UTC 时刻跨 06:00 时只记录窗口内部分", TrackerSplitsAtWindowBoundary),
    ("重叠区间合并且不重复计时", OverlappingIntervalsMerge),
    ("时长格式覆盖小时、分钟与秒", DurationFormats),
    ("数据可原子保存并往返读取", WorkDataRoundTrips),
    ("损坏的数据文件会被隔离而不阻止启动", CorruptDataIsQuarantined),
    ("设置文件缺失时使用默认值并约束阈值", SettingsDefaultsAndNormalization),
    ("计时策略按口径处理暂停、锁屏与空闲", TrackingPolicyRules),
    ("系统无偏时钟只按实际唤醒时间前进", SystemUnbiasedClockAdvances),
    ("工作计划可持久化并规范完成时间与枚举", PlanStoreRoundTrip),
    ("长时工作提醒按连续工作时长与稍后提醒状态机运行", ReminderControllerRules),
    ("周/月/季度报告周期及跨时区边界正确", ReportPeriodBoundaries),
    ("总结提示词只把本周期完成的任务列为已完成", ReportPromptOnlyIncludesPeriodCompleted),
    ("Agent 默认配置与升级合并保持 DSH、OpenCode 与 Claude 可用", AgentSettingsDefaultsAndMerge),
    ("Agent 命令解析支持 PATH、可执行文件与 cmd 包装器", AgentCommandResolverFindsCommands),
    ("Agent 子进程可读取提示词文件并返回输出", AgentProcessRunnerRunsBatchWrapper),
    ("Agent 非零退出码会返回明确错误", AgentProcessRunnerReportsFailure),
    ("OpenCode JSON 事件只提取最后一步的正文", AgentOutputParserExtractsFinalStep),
    ("报告内工作时长的区间交集计算正确", WorkDurationOverlapIsClipped),
};

var failures = 0;
var index = 0;
foreach (var (name, run) in tests)
{
    index++;
    try
    {
        run();
        Console.WriteLine($"  PASS  {index:00}  {name}");
    }
    catch (Exception ex)
    {
        failures++;
        Console.WriteLine($"  FAIL  {index:00}  {name}");
        Console.WriteLine($"        {ex.Message}");
    }
}

Console.WriteLine();
Console.WriteLine(failures == 0
    ? $"全部通过：{tests.Count} 项测试"
    : $"通过 {tests.Count - failures} 项，失败 {failures} 项");
return failures == 0 ? 0 : 1;

static void ConsecutiveHeartbeatsAccumulate()
{
    using var temp = new TempDirectory();
    var (clock, calendar, store, tracker, day) = CreateTracker(temp.Path, StartInstant());
    tracker.Observe(true);
    clock.Advance(TimeSpan.FromSeconds(5));
    tracker.Observe(true);
    clock.Advance(TimeSpan.FromSeconds(7));
    tracker.Observe(true);

    Equal(TimeSpan.FromSeconds(12), tracker.GetTotal(day));
    True(tracker.HasUnsavedChanges, "应存在未保存的观测区间");
    True(tracker.Flush(), "首次 Flush 应写入");
    False(tracker.HasUnsavedChanges, "Flush 后不应仍有脏数据");
    Equal(TimeSpan.FromSeconds(12), store.Load().GetTotal(day));
}

static void SleepGapIsExcluded()
{
    using var temp = new TempDirectory();
    var (clock, _, _, tracker, day) = CreateTracker(temp.Path, StartInstant());
    tracker.Observe(true);
    clock.Advance(TimeSpan.FromSeconds(5));
    tracker.Observe(true);

    clock.Sleep(TimeSpan.FromHours(2));
    tracker.Observe(true);
    clock.Advance(TimeSpan.FromSeconds(3));
    tracker.Observe(true);

    Equal(TimeSpan.FromSeconds(8), tracker.GetTotal(day));
}

static void InactiveGapIsExcluded()
{
    using var temp = new TempDirectory();
    var (clock, _, _, tracker, day) = CreateTracker(temp.Path, StartInstant());
    tracker.Observe(true);
    clock.Advance(TimeSpan.FromSeconds(5));
    tracker.Observe(true);

    clock.Advance(TimeSpan.FromSeconds(1));
    tracker.Observe(false); // the preceding second was active
    clock.Advance(TimeSpan.FromMinutes(10));
    tracker.Observe(false);
    tracker.Observe(true); // no time was active during this gap
    clock.Advance(TimeSpan.FromSeconds(4));
    tracker.Observe(true);

    Equal(TimeSpan.FromSeconds(10), tracker.GetTotal(day));
}

static void ClosedApplicationDoesNotBackfill()
{
    using var temp = new TempDirectory();
    var start = StartInstant();
    var clock = new FakeClock(start);
    var calendar = ChinaCalendar();
    var store = new WorkDataStore(System.IO.Path.Combine(temp.Path, "work-data.json"));
    var first = new WorkTracker(clock, calendar, store, new WorkData());
    var day = calendar.GetDisplayedWorkday(start);

    first.Observe(true);
    clock.Advance(TimeSpan.FromSeconds(30));
    first.Observe(true);
    first.Flush();

    // The application is closed while the computer remains awake.
    clock.Advance(TimeSpan.FromHours(1));

    var second = new WorkTracker(clock, calendar, store, store.Load());
    second.Observe(true); // new baseline; time since the previous process is not counted
    clock.Advance(TimeSpan.FromSeconds(5));
    second.Observe(true);

    Equal(TimeSpan.FromSeconds(35), second.GetTotal(day));
}

static void TinyHeartbeatGapsAreBridged()
{
    using var temp = new TempDirectory();
    var (clock, _, _, tracker, day) = CreateTracker(temp.Path, StartInstant());
    tracker.Observe(true);
    clock.Advance(TimeSpan.FromSeconds(1));
    tracker.Observe(true);
    clock.AddWallClockOnly(TimeSpan.FromMilliseconds(20));
    clock.Advance(TimeSpan.FromSeconds(1));
    tracker.Observe(true);

    Equal(1, tracker.GetIntervals(day).Count);
    Equal(TimeSpan.FromSeconds(2.02), tracker.GetTotal(day));
}

static void BackwardClockDoesNotProduceNegativeTime()
{
    using var temp = new TempDirectory();
    var (clock, _, _, tracker, day) = CreateTracker(temp.Path, StartInstant());
    tracker.Observe(true);
    clock.Advance(TimeSpan.FromSeconds(5));
    tracker.Observe(true);
    clock.AdjustWallClock(TimeSpan.FromMinutes(-10));
    tracker.Observe(true);
    clock.Advance(TimeSpan.FromSeconds(2));
    tracker.Observe(true);

    True(tracker.GetTotal(day) >= TimeSpan.FromSeconds(5), "计时不应回退");
    True(tracker.GetTotal(day) <= TimeSpan.FromSeconds(7), "不应为倒退的钟表时间额外计数");
}

static void CalendarBoundaries()
{
    var calendar = ChinaCalendar();
    var day = new DateOnly(2026, 12, 23);

    Equal(new DateTimeOffset(2026, 12, 22, 22, 0, 0, TimeSpan.Zero), calendar.GetWindowStartUtc(day));
    Equal(new DateTimeOffset(2026, 12, 23, 18, 0, 0, TimeSpan.Zero), calendar.GetWindowEndUtc(day));
    Equal(TimeSpan.FromHours(20), calendar.GetWindowLength(day));

    Equal(day, calendar.GetWorkdayContaining(Local(calendar, day, 6, 0)));
    Equal(day, calendar.GetWorkdayContaining(Local(calendar, day, 23, 59)));
    Equal(day, calendar.GetWorkdayContaining(Local(calendar, day.AddDays(1), 0, 0)));
    Equal(day, calendar.GetWorkdayContaining(Local(calendar, day.AddDays(1), 1, 59)));
    Equal<DateOnly?>(null, calendar.GetWorkdayContaining(Local(calendar, day.AddDays(1), 2, 0)));
    Equal<DateOnly?>(null, calendar.GetWorkdayContaining(Local(calendar, day.AddDays(1), 5, 59)));
    Equal(day.AddDays(1), calendar.GetWorkdayContaining(Local(calendar, day.AddDays(1), 6, 0)));
}

static void AfterMidnightBelongsToStartingWorkday()
{
    var calendar = ChinaCalendar();
    var day = new DateOnly(2026, 12, 23);
    var slices = calendar.Split(
        Local(calendar, day.AddDays(1), 0, 30),
        Local(calendar, day.AddDays(1), 1, 45)).ToList();

    Equal(1, slices.Count);
    Equal(day, slices[0].Workday);
    Equal(TimeSpan.FromMinutes(75), slices[0].EndUtc - slices[0].StartUtc);
}

static void BreakHoursAreIgnored()
{
    var calendar = ChinaCalendar();
    var day = new DateOnly(2026, 12, 23);
    var slices = calendar.Split(
        Local(calendar, day.AddDays(1), 1, 30),
        Local(calendar, day.AddDays(1), 6, 30)).ToList();

    Equal(2, slices.Count);
    Equal(day, slices[0].Workday);
    Equal(TimeSpan.FromMinutes(30), slices[0].EndUtc - slices[0].StartUtc);
    Equal(Local(calendar, day.AddDays(1), 2, 0), slices[0].EndUtc);
    Equal(day.AddDays(1), slices[1].Workday);
    Equal(TimeSpan.FromMinutes(30), slices[1].EndUtc - slices[1].StartUtc);
}

static void DisplayedWorkdayRules()
{
    var calendar = ChinaCalendar();
    var day = new DateOnly(2026, 12, 23);

    Equal(day.AddDays(-1), calendar.GetDisplayedWorkday(Local(calendar, day, 0, 30)));
    Equal(day.AddDays(-1), calendar.GetDisplayedWorkday(Local(calendar, day, 3, 0)));
    Equal(day.AddDays(-1), calendar.GetDisplayedWorkday(Local(calendar, day, 5, 59)));
    Equal(day, calendar.GetDisplayedWorkday(Local(calendar, day, 6, 0)));
    Equal(day, calendar.GetDisplayedWorkday(Local(calendar, day, 23, 59)));
}

static void TrackerSplitsAtWindowBoundary()
{
    using var temp = new TempDirectory();
    var calendar = ChinaCalendar();
    var localDay = new DateOnly(2026, 12, 23);
    var start = Local(calendar, localDay, 5, 59, 50);
    var (clock, _, _, tracker, _) = CreateTracker(temp.Path, start, calendar);

    tracker.Observe(true);
    clock.Advance(TimeSpan.FromSeconds(20));
    tracker.Observe(true);

    Equal(TimeSpan.Zero, tracker.GetTotal(localDay.AddDays(-1)));
    Equal(TimeSpan.FromSeconds(10), tracker.GetTotal(localDay));
    Equal(Local(calendar, localDay, 6, 0), tracker.GetIntervals(localDay)[0].Start);
}

static void OverlappingIntervalsMerge()
{
    var start = new DateTimeOffset(2026, 12, 23, 0, 0, 0, TimeSpan.Zero);
    var intervals = new[]
    {
        new TimeInterval(start.AddMinutes(10), start.AddMinutes(20)),
        new TimeInterval(start, start.AddMinutes(15)),
        new TimeInterval(start.AddMinutes(20), start.AddMinutes(30)),
        new TimeInterval(start.AddMinutes(25), start.AddMinutes(40)),
    };

    var merged = TimeInterval.Merge(intervals);
    Equal(1, merged.Count);
    Equal(start, merged[0].Start);
    Equal(start.AddMinutes(40), merged[0].End);

    var day = new DateOnly(2026, 12, 23);
    var data = new WorkData();
    foreach (var interval in intervals)
        data.AddInterval(day, interval);
    Equal(TimeSpan.FromMinutes(40), data.GetTotal(day));
}

static void DurationFormats()
{
    Equal("00:00:00", DurationFormatter.Clock(TimeSpan.Zero));
    Equal("02:05:09", DurationFormatter.Clock(new TimeSpan(2, 5, 9)));
    Equal("120:00:00", DurationFormatter.Clock(TimeSpan.FromHours(120)));
    Equal("0 分钟", DurationFormatter.Long(TimeSpan.Zero));
    Equal("不足 1 秒", DurationFormatter.Long(TimeSpan.FromMilliseconds(400)));
    Equal("45 秒", DurationFormatter.Long(TimeSpan.FromSeconds(45)));
    Equal("不足 1 分钟", DurationFormatter.Long(TimeSpan.FromSeconds(45), allowSeconds: false));
    Equal("2 小时 5 分", DurationFormatter.Long(new TimeSpan(2, 5, 49)));
    Equal("3 小时", DurationFormatter.Long(TimeSpan.FromHours(3)));
    Equal("2h 05m", DurationFormatter.Short(new TimeSpan(2, 5, 0)));
    Equal("3h", DurationFormatter.Short(TimeSpan.FromHours(3)));
    Equal("45m", DurationFormatter.Short(TimeSpan.FromMinutes(45)));
    Equal("<1m", DurationFormatter.Short(TimeSpan.FromSeconds(30)));
}

static void WorkDataRoundTrips()
{
    using var temp = new TempDirectory();
    var path = System.IO.Path.Combine(temp.Path, "nested", "work-data.json");
    var store = new WorkDataStore(path);
    var day = new DateOnly(2026, 12, 23);
    var start = new DateTimeOffset(2026, 12, 22, 22, 0, 0, TimeSpan.Zero);
    var data = new WorkData();
    data.AddInterval(day, new TimeInterval(start, start.AddMinutes(45)));
    store.Save(data);

    var loaded = new WorkDataStore(path).Load();
    Equal(TimeSpan.FromMinutes(45), loaded.GetTotal(day));
    Equal(0, Directory.GetFiles(System.IO.Path.GetDirectoryName(path)!, "*.tmp").Length);
    var json = File.ReadAllText(path);
    False(json.Contains("\"duration\"", StringComparison.OrdinalIgnoreCase), "派生时长不应写入数据文件");
}

static void CorruptDataIsQuarantined()
{
    using var temp = new TempDirectory();
    var path = System.IO.Path.Combine(temp.Path, "work-data.json");
    File.WriteAllText(path, "{ not valid json");

    var store = new WorkDataStore(path);
    var loaded = store.Load();

    Equal(0, loaded.RecordedDayCount);
    True(store.LastLoadError is not null, "应报告读取错误");
    True(Directory.GetFiles(temp.Path, "work-data.corrupt-*.json").Length == 1, "损坏文件应保留为备份");
    False(File.Exists(path), "原路径应腾空，便于写入新数据");
}

static void SettingsDefaultsAndNormalization()
{
    using var temp = new TempDirectory();
    var store = new SettingsStore(System.IO.Path.Combine(temp.Path, "settings.json"));
    var defaults = store.Load();
    False(defaults.IdlePauseEnabled, "默认按电脑运行计时");
    Equal(5, defaults.IdleThresholdMinutes);
    True(defaults.MinimizeToTrayOnClose, "默认关闭窗口后驻留托盘");

    store.Save(new AppSettings { IdleThresholdMinutes = 9999, IdlePauseEnabled = true });
    var loaded = new SettingsStore(store.FilePath).Load();
    True(loaded.IdlePauseEnabled, "设置应持久化");
    Equal(AppSettings.MaximumIdleThresholdMinutes, loaded.IdleThresholdMinutes);
}

static void SystemUnbiasedClockAdvances()
{
    var clock = new SystemTrackerClock();
    var utc0 = clock.UtcNow;
    var unbiased0 = clock.UnbiasedElapsed;
    Thread.Sleep(120);
    var utc1 = clock.UtcNow;
    var unbiased1 = clock.UnbiasedElapsed;

    True(unbiased1 > unbiased0, "无偏时钟应前进");
    True(unbiased1 - unbiased0 < TimeSpan.FromSeconds(2), "无偏时钟单位应为 100ns，而不是毫秒或秒");
    True(utc1 > utc0, "UTC 时钟应前进");
    True((unbiased1 - unbiased0).TotalSeconds is >= 0.08 and <= 0.8, "无偏时钟应与实际等待时间接近");
}

static void TrackingPolicyRules()
{
    var deviceOnly = new AppSettings { IdlePauseEnabled = false };
    var inUseOnly = new AppSettings { IdlePauseEnabled = true, IdleThresholdMinutes = 5 };

    True(TrackingPolicy.IsCountable(false, deviceOnly, isLocked: true, isIdle: true), "默认口径应统计唤醒运行时间");
    False(TrackingPolicy.IsCountable(true, deviceOnly, isLocked: false, isIdle: false), "手动暂停始终停止计时");
    False(TrackingPolicy.IsCountable(false, inUseOnly, isLocked: true, isIdle: false), "仅使用口径锁屏时暂停");
    False(TrackingPolicy.IsCountable(false, inUseOnly, isLocked: false, isIdle: true), "仅使用口径空闲时暂停");
    True(TrackingPolicy.IsCountable(false, inUseOnly, isLocked: false, isIdle: false), "解锁且不空闲时应计时");
}

static void PlanStoreRoundTrip()
{
    using var temp = new TempDirectory();
    var path = System.IO.Path.Combine(temp.Path, "plans.json");
    var store = new PlanStore(path);
    var start = new DateTimeOffset(2026, 12, 23, 1, 0, 0, TimeSpan.Zero);
    var updated = new DateTimeOffset(2026, 12, 23, 10, 30, 0, TimeSpan.Zero);
    var document = new PlanDocument();
    document.Plans.Add(new WorkPlan
    {
        Title = "  完成工作助手首版  ",
        StartAt = start,
        DeadlineAt = start.AddHours(8),
        Urgency = PlanUrgency.Critical,
        Objective = " 实现计划模块 ",
        Deliverable = " 可运行的发布包 ",
        Status = WorkPlanStatus.Completed,
        UpdatedAt = updated,
    });
    store.Save(document);

    var loaded = new PlanStore(path).Load();
    Equal(1, loaded.Plans.Count);
    var plan = loaded.Plans[0];
    Equal("完成工作助手首版", plan.Title);
    Equal("实现计划模块", plan.Objective);
    Equal("可运行的发布包", plan.Deliverable);
    Equal(PlanUrgency.Critical, plan.Urgency);
    Equal(WorkPlanStatus.Completed, plan.Status);
    Equal<DateTimeOffset?>(updated, plan.CompletedAt);
    True(plan.Id != Guid.Empty, "计划应获得持久 id");

    var json = File.ReadAllText(path);
    True(json.Contains("\"urgency\": \"Critical\""), "紧急程度应以可读字符串保存");
    True(json.Contains("\"status\": \"Completed\""), "状态应以可读字符串保存");

    plan.Status = WorkPlanStatus.Open;
    plan.Normalize();
    Equal<DateTimeOffset?>(null, plan.CompletedAt);
    Equal("待办", PlanMetadata.StatusLabel(WorkPlanStatus.Open));
    Equal("紧急", PlanMetadata.UrgencyLabel(PlanUrgency.Critical));
}

static void ReminderControllerRules()
{
    var controller = new WorkReminderController(enabled: true, intervalMinutes: 60, snoozeMinutes: 10);
    var now = new DateTimeOffset(2026, 12, 23, 9, 0, 0, TimeSpan.FromHours(8));

    for (var minute = 1; minute <= 59; minute++)
    {
        now = now.AddMinutes(1);
        Equal(ReminderTickResult.None, controller.Tick(TimeSpan.FromMinutes(1), now, true, true));
    }
    now = now.AddMinutes(1);
    Equal(ReminderTickResult.ShowReminder, controller.Tick(TimeSpan.FromMinutes(1), now, true, true));
    Equal(ReminderTickResult.None, controller.Tick(TimeSpan.FromMinutes(1), now.AddMinutes(1), true, true));

    controller.NotifyPromptDismissed(snooze: true, now);
    Equal(ReminderTickResult.None, controller.Tick(TimeSpan.FromMinutes(9), now.AddMinutes(9), true, true));
    Equal(ReminderTickResult.ShowReminder, controller.Tick(TimeSpan.FromMinutes(1), now.AddMinutes(10), true, true));

    controller.NotifyPromptDismissed(snooze: false, now.AddMinutes(10));
    Equal(ReminderTickResult.None, controller.Tick(TimeSpan.FromMinutes(59), now.AddMinutes(70), true, true));
    Equal(ReminderTickResult.ShowReminder, controller.Tick(TimeSpan.FromMinutes(1), now.AddMinutes(71), true, true));

    controller.NotifyPromptDismissed(snooze: false, now.AddMinutes(71));
    Equal(ReminderTickResult.None, controller.Tick(TimeSpan.FromMinutes(30), now.AddMinutes(101), false, true));
    Equal(ReminderTickResult.None, controller.Tick(TimeSpan.FromMinutes(30), now.AddMinutes(131), true, true));
    Equal(ReminderTickResult.None, controller.Tick(TimeSpan.FromMinutes(29), now.AddMinutes(160), true, true));
    Equal(ReminderTickResult.ShowReminder, controller.Tick(TimeSpan.FromMinutes(1), now.AddMinutes(161), true, true));

    var disabled = new WorkReminderController(enabled: false, intervalMinutes: 60, snoozeMinutes: 10);
    Equal(ReminderTickResult.None, disabled.Tick(TimeSpan.FromHours(5), now, true, true));
}

static void ReportPeriodBoundaries()
{
    var zone = ChinaCalendar().TimeZone;
    var anchor = new DateOnly(2026, 12, 23);
    var week = ReportPeriodFactory.Create(ReportPeriodType.Week, anchor, zone);
    Equal(new DateOnly(2026, 12, 21), week.StartDate);
    Equal(new DateOnly(2026, 12, 28), week.EndDateExclusive);
    Equal(new DateOnly(2026, 12, 27), week.LastDate);
    Equal("2026 年第 52 周", week.Label);
    Equal("week:2026-12-21", week.Key);
    Equal(new DateTimeOffset(2026, 12, 20, 16, 0, 0, TimeSpan.Zero), week.StartUtc);
    Equal(new DateTimeOffset(2026, 12, 27, 16, 0, 0, TimeSpan.Zero), week.EndUtc);
    Equal("周报", PlanMetadata.ReportLabel(week.Type));

    var month = ReportPeriodFactory.Create(ReportPeriodType.Month, anchor, zone);
    Equal(new DateOnly(2026, 12, 1), month.StartDate);
    Equal(new DateOnly(2027, 1, 1), month.EndDateExclusive);
    Equal("2026 年 12 月", month.Label);
    Equal("month:2026-12-01", month.Key);

    var quarter = ReportPeriodFactory.Create(ReportPeriodType.Quarter, anchor, zone);
    Equal(new DateOnly(2026, 10, 1), quarter.StartDate);
    Equal(new DateOnly(2027, 1, 1), quarter.EndDateExclusive);
    Equal("2026 年第 4 季度", quarter.Label);
    Equal("quarter:2026-10-01", quarter.Key);

    Equal(new DateOnly(2026, 12, 14), ReportPeriodFactory.Shift(week, -1, zone).StartDate);
    Equal(new DateOnly(2026, 11, 1), ReportPeriodFactory.Shift(month, -1, zone).StartDate);
    Equal("2027 年第 1 季度", ReportPeriodFactory.Shift(quarter, 1, zone).Label);

    var nowUtc = new DateTimeOffset(2026, 12, 23, 11, 30, 0, TimeSpan.Zero);
    Equal("week:2026-12-21", ReportPeriodFactory.Current(ReportPeriodType.Week, nowUtc, zone).Key);
    Equal("month:2026-12-01", ReportPeriodFactory.Current(ReportPeriodType.Month, nowUtc, zone).Key);
    Equal("quarter:2026-10-01", ReportPeriodFactory.Current(ReportPeriodType.Quarter, nowUtc, zone).Key);
}

static void ReportPromptOnlyIncludesPeriodCompleted()
{
    var calendar = ChinaCalendar();
    var period = ReportPeriodFactory.Create(ReportPeriodType.Week, new DateOnly(2026, 12, 23), calendar.TimeZone);
    var completedAt = Local(calendar, new DateOnly(2026, 12, 23), 10, 0);
    var plans = new[]
    {
        new WorkPlan
        {
            Title = "完成任务A",
            StartAt = Local(calendar, new DateOnly(2026, 12, 22), 9, 0),
            DeadlineAt = Local(calendar, new DateOnly(2026, 12, 24), 18, 0),
            Urgency = PlanUrgency.High,
            Objective = "目标A-交付工作助手",
            Deliverable = "交付A-可运行安装包",
            Status = WorkPlanStatus.Completed,
            CompletedAt = completedAt,
            UpdatedAt = completedAt,
        },
        new WorkPlan
        {
            Title = "上周完成任务",
            StartAt = Local(calendar, new DateOnly(2026, 12, 17), 9, 0),
            DeadlineAt = Local(calendar, new DateOnly(2026, 12, 18), 18, 0),
            Status = WorkPlanStatus.Completed,
            CompletedAt = Local(calendar, new DateOnly(2026, 12, 20), 16, 0),
            UpdatedAt = Local(calendar, new DateOnly(2026, 12, 20), 16, 0),
        },
        new WorkPlan
        {
            Title = "待办任务B",
            StartAt = Local(calendar, new DateOnly(2026, 12, 23), 14, 0),
            DeadlineAt = Local(calendar, new DateOnly(2026, 12, 25), 18, 0),
            Urgency = PlanUrgency.Medium,
            Objective = "目标B-评审报告",
            Deliverable = "交付B-评审纪要",
            Status = WorkPlanStatus.InProgress,
        },
        new WorkPlan
        {
            Title = "未来任务C",
            StartAt = Local(calendar, period.EndDateExclusive, 9, 0),
            DeadlineAt = Local(calendar, period.EndDateExclusive.AddDays(1), 18, 0),
            Status = WorkPlanStatus.Open,
        },
        new WorkPlan
        {
            Title = "已取消任务D",
            StartAt = Local(calendar, new DateOnly(2026, 12, 22), 9, 0),
            DeadlineAt = Local(calendar, new DateOnly(2026, 12, 23), 18, 0),
            Status = WorkPlanStatus.Cancelled,
            UpdatedAt = Local(calendar, new DateOnly(2026, 12, 22), 15, 0),
        },
    };
    var format = new ReportFormatSettings
    {
        Preset = ReportFormatPreset.Custom,
        CustomInstruction = "CUSTOM_INSTRUCTION_用三列表格总结",
    };
    var prompt = ReportPromptBuilder.Build(
        period,
        new TimeSpan(3, 25, 0),
        plans,
        calendar.TimeZone,
        format,
        Local(calendar, new DateOnly(2026, 12, 23), 19, 0));

    True(prompt.Contains(format.CustomInstruction), "应包含用户配置的报告格式");
    True(prompt.Contains("本周期内已完成任务数：1"), "只统计本周期完成的任务");
    True(prompt.Contains("累计运行时长）：3 小时 25 分"), "应包含周期内工作时长");
    True(prompt.Contains("交付A-可运行安装包"), "应包含交付结果");
    True(prompt.Contains("目标B-评审报告"), "应包含待办目标");
    True(prompt.Contains("本周期内标记为已取消的任务数：1"), "应包含取消任务计数");

    var completedHeader = prompt.IndexOf("## 已完成任务", StringComparison.Ordinal);
    var activeHeader = prompt.IndexOf("## 待办与进行中任务", StringComparison.Ordinal);
    var outputHeader = prompt.IndexOf("## 输出要求", StringComparison.Ordinal);
    True(prompt.IndexOf("完成任务A", StringComparison.Ordinal) is var a && a > completedHeader && a < activeHeader, "任务A应位于已完成清单");
    True(prompt.IndexOf("上周完成任务", StringComparison.Ordinal) < 0, "周期外完成的任务不应列为已完成");
    True(prompt.IndexOf("未来任务C", StringComparison.Ordinal) < 0, "周期开始太晚的未来任务不应进入本期清单");
    True(prompt.IndexOf("待办任务B", StringComparison.Ordinal) is var b && b > activeHeader && b < outputHeader, "任务B应位于待办清单");
}

static void AgentSettingsDefaultsAndMerge()
{
    var defaults = new AgentSettings();
    defaults.Normalize();
    True(defaults.Profiles.Any(p => p.Id == "opencode" && p.Enabled), "默认包含 OpenCode");
    True(defaults.Profiles.Any(p => p.Id == "dsh" && p.Enabled), "默认包含 DSH");
    True(defaults.Profiles.Any(p => p.Id == "claude"), "默认包含 Claude Code");
    True(defaults.Profiles.Any(p => p.Id == "custom"), "默认包含自定义 Agent");
    Equal("opencode", defaults.DefaultAgentId);
    var openCode = defaults.Profiles.First(p => p.Id == "opencode");
    Equal(AgentOutputFormat.OpenCodeJson, openCode.OutputFormat);
    True(openCode.Arguments.Contains("--pure") && openCode.Arguments.Contains("--format"), "OpenCode 默认应以纯模式与 JSON 事件运行");

    defaults.Profiles.RemoveAll(p => p.Id == "dsh");
    defaults.Profiles.First(p => p.Id == "opencode").Enabled = false;
    defaults.DefaultAgentId = "opencode";
    defaults.Normalize();
    True(defaults.Profiles.Any(p => p.Id == "dsh"), "升级应补回缺失的内置 Agent");
    True(defaults.DefaultAgentId != "opencode", "默认 Agent 被禁用后应选择另一个已启用 Agent");
    False(defaults.Profiles.First(p => p.Id == "claude").Enabled, "用户禁用的 Agent 不应被悄悄开启");

    using var temp = new TempDirectory();
    var store = new AgentSettingsStore(System.IO.Path.Combine(temp.Path, "agents.json"));
    var profile = store.Load().Profiles.First(p => p.Id == "custom");
    profile.Command = "my-agent";
    profile.Arguments = new List<string> { "{promptFile}" };
    var settings = store.Load();
    settings.Profiles.First(p => p.Id == "custom").Command = profile.Command;
    settings.Profiles.First(p => p.Id == "custom").Arguments = profile.Arguments;
    settings.Profiles.First(p => p.Id == "custom").Enabled = true;
    settings.DefaultAgentId = "custom";
    store.Save(settings);
    var reloaded = new AgentSettingsStore(store.FilePath).Load();
    Equal("custom", reloaded.DefaultAgentId);
    Equal("my-agent", reloaded.Profiles.First(p => p.Id == "custom").Command);
    Equal("{promptFile}", reloaded.Profiles.First(p => p.Id == "custom").Arguments[0]);
}

static void AgentCommandResolverFindsCommands()
{
    True(AgentCommandResolver.TryResolve("cmd", out var cmd, out var error), error ?? "应找到 cmd.exe");
    True(cmd is not null && cmd.BatchFilePath is null && File.Exists(cmd.ExecutablePath), "cmd 应解析为可执行文件");

    using var temp = new TempDirectory();
    var wrapper = System.IO.Path.Combine(temp.Path, "mock agent.cmd");
    File.WriteAllText(wrapper, "@echo off\r\n");
    True(AgentCommandResolver.TryResolve(wrapper, out var resolved, out error), error ?? "应找到 .cmd 包装器");
    Equal(wrapper, resolved!.BatchFilePath);
    True(resolved.ExecutablePath.EndsWith("cmd.exe", StringComparison.OrdinalIgnoreCase), "包装器应经 cmd.exe 运行");

    False(AgentCommandResolver.TryResolve("work-assistant-command-that-does-not-exist-xyz", out _, out error), "不存在的命令应报错");
    True(!string.IsNullOrWhiteSpace(error), "应提供未找到原因");
    False(AgentCommandResolver.TryResolve("script.ps1", out _, out error), "不支持的脚本类型应报错");
}

static void AgentProcessRunnerRunsBatchWrapper()
{
    using var temp = new TempDirectory();
    var wrapper = System.IO.Path.Combine(temp.Path, "mock agent.cmd");
    File.WriteAllText(wrapper, "@echo off\r\necho MOCK_OK %~1\r\n", System.Text.Encoding.ASCII);
    var profile = new AgentProfile
    {
        Id = "mock",
        Name = "Mock",
        Command = wrapper,
        Arguments = new List<string> { "{promptFile}", "hello world" },
        TimeoutSeconds = 20,
    };
    var runner = new AgentProcessRunner(System.IO.Path.Combine(temp.Path, "runs"));
    var result = runner.RunAsync(profile, "# FULL PROMPT\n中文内容", "测试任务").GetAwaiter().GetResult();
    True(result.Success, $"Mock Agent 应成功：{result.Error}");
    True(result.Output.Contains("MOCK_OK") && result.Output.Contains("request.md"), $"输出应回显提示词文件路径：{result.Output}");
    Equal(0, result.ExitCode);
    var requestPath = System.IO.Path.Combine(result.RunDirectory, "request.md");
    True(File.Exists(requestPath), "应在独立运行目录写入请求文件");
    Equal("# FULL PROMPT\n中文内容", File.ReadAllText(requestPath));
    True(File.Exists(System.IO.Path.Combine(result.RunDirectory, "result.json")), "应写入诊断结果");
}

static void AgentProcessRunnerReportsFailure()
{
    using var temp = new TempDirectory();
    var wrapper = System.IO.Path.Combine(temp.Path, "failing.cmd");
    File.WriteAllText(wrapper, "@echo off\r\necho failed-on-purpose 1>&2\r\nexit /b 7\r\n", System.Text.Encoding.ASCII);
    var profile = new AgentProfile
    {
        Id = "mock-fail",
        Name = "Mock Fail",
        Command = wrapper,
        Arguments = new List<string>(),
        TimeoutSeconds = 20,
    };
    var runner = new AgentProcessRunner(System.IO.Path.Combine(temp.Path, "runs"));
    var result = runner.RunAsync(profile, "prompt", "失败测试", CancellationToken.None).GetAwaiter().GetResult();
    False(result.Success, "非零退出码不应视为成功");
    Equal(7, result.ExitCode);
    True(result.Error.Contains("7") && result.Error.Contains("failed-on-purpose"), $"错误应包含退出码和 stderr：{result.Error}");
}

static void WorkDurationOverlapIsClipped()
{
    var start = new DateTimeOffset(2026, 12, 23, 0, 0, 0, TimeSpan.Zero);
    var intervals = new[]
    {
        new TimeInterval(start.AddHours(-1), start.AddHours(1)),
        new TimeInterval(start.AddHours(2), start.AddHours(4)),
        new TimeInterval(start.AddHours(5), start.AddHours(6)),
    };
    Equal(TimeSpan.FromHours(3), TimeInterval.TotalOverlap(intervals, start, start.AddHours(4)));
    Equal(TimeSpan.Zero, TimeInterval.TotalOverlap(intervals, start.AddHours(10), start.AddHours(11)));
}

static void AgentOutputParserExtractsFinalStep()
{
    var raw = string.Join("\n", new[]
    {
        """{"type":"step_start","part":{}}""",
        """{"type":"text","part":{"type":"text","text":"我先检查数据。"}}""",
        """{"type":"step_finish","part":{"reason":"tool"}}""",
        """{"type":"step_start","part":{}}""",
        """{"type":"text","part":{"type":"text","text":"## 最终报告\n内容"}}""",
        """{"type":"text","part":{"type":"text","text":"第二段"}}""",
        """{"type":"step_finish","part":{"reason":"stop"}}""",
    });
    var parsed = AgentOutputParser.Extract(AgentOutputFormat.OpenCodeJson, raw);
    Equal("## 最终报告\n内容\n\n第二段", parsed);
    True(!parsed.Contains("我先检查数据"), "不应把中间步骤混入报告");
    Equal("普通文本", AgentOutputParser.Extract(AgentOutputFormat.PlainText, "  普通文本  "));
    Equal(string.Empty, AgentOutputParser.Extract(AgentOutputFormat.OpenCodeJson, "not-json"));
}

static (FakeClock Clock, WorkdayCalendar Calendar, WorkDataStore Store, WorkTracker Tracker, DateOnly Day)
    CreateTracker(string directory, DateTimeOffset start, WorkdayCalendar? calendar = null)
{
    calendar ??= ChinaCalendar();
    var clock = new FakeClock(start);
    var store = new WorkDataStore(System.IO.Path.Combine(directory, "work-data.json"));
    var tracker = new WorkTracker(clock, calendar, store, new WorkData());
    return (clock, calendar, store, tracker, calendar.GetDisplayedWorkday(start));
}

static DateTimeOffset StartInstant()
{
    var calendar = ChinaCalendar();
    return Local(calendar, new DateOnly(2026, 12, 23), 9, 0);
}

static WorkdayCalendar ChinaCalendar() =>
    new(TimeZoneInfo.FindSystemTimeZoneById("China Standard Time"));

static DateTimeOffset Local(WorkdayCalendar calendar, DateOnly day, int hour, int minute, int second = 0)
{
    var local = day.ToDateTime(new TimeOnly(hour, minute, second), DateTimeKind.Unspecified);
    return new DateTimeOffset(local, calendar.TimeZone.GetUtcOffset(local));
}

static void Equal<T>(T expected, T actual)
{
    if (!EqualityComparer<T>.Default.Equals(expected, actual))
        throw new Exception($"期望 {expected}，实际 {actual}");
}

static void True(bool condition, string message)
{
    if (!condition)
        throw new Exception(message);
}

static void False(bool condition, string message) => True(!condition, message);

sealed class FakeClock : ITrackerClock
{
    private DateTimeOffset _utcNow;
    private TimeSpan _unbiased;

    public FakeClock(DateTimeOffset start)
    {
        _utcNow = start.ToUniversalTime();
        _unbiased = TimeSpan.FromDays(1);
    }

    public DateTimeOffset UtcNow => _utcNow;
    public TimeSpan UnbiasedElapsed => _unbiased;

    public void Advance(TimeSpan amount)
    {
        _utcNow += amount;
        _unbiased += amount;
    }

    public void Sleep(TimeSpan amount)
    {
        _utcNow += amount;
        // Unbiased uptime deliberately does not move while the machine sleeps.
    }

    public void AddWallClockOnly(TimeSpan amount) => _utcNow += amount;
    public void AdjustWallClock(TimeSpan amount) => _utcNow += amount;
}

sealed class TempDirectory : IDisposable
{
    public TempDirectory()
    {
        Path = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "WorkAssistantTests", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(Path);
    }

    public string Path { get; }

    public void Dispose()
    {
        try { Directory.Delete(Path, recursive: true); }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }
}
