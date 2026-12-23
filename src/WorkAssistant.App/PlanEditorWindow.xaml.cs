using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using WorkAssistant.Core;

namespace WorkAssistant.App;

public partial class PlanEditorWindow : Window
{
    private static readonly string[] DateFormats = { "yyyy-MM-dd", "yyyy-M-d", "yyyy/M/d", "yyyy/MM/dd" };
    private static readonly string[] TimeFormats = { "H:mm", "HH:mm" };
    private readonly App _app;
    private readonly WorkPlan? _editing;

    public PlanEditorWindow(App app, WorkPlan? plan, DateOnly defaultDate)
    {
        _app = app;
        _editing = plan?.Clone();
        InitializeComponent();
        MaxHeight = Math.Max(600, SystemParameters.WorkArea.Height - 24);

        if (_editing is not null)
        {
            HeaderText.Text = "编辑工作计划";
            HeaderSubtitle.Text = "更新目标、截止时间或交付结果，完成后会同步到总结数据";
            SaveButton.Content = "保存修改";
            PopulateFrom(_editing);
        }
        else
        {
            StartDateBox.Text = defaultDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            StartTimeBox.Text = "09:00";
            DeadlineDateBox.Text = defaultDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            DeadlineTimeBox.Text = "18:00";
            MediumRadio.IsChecked = true;
            StatusBox.SelectedIndex = 0;
        }
    }

    public WorkPlan? ResultPlan { get; private set; }

    private void PopulateFrom(WorkPlan plan)
    {
        TitleBox.Text = plan.Title;
        ObjectiveBox.Text = plan.Objective;
        DeliverableBox.Text = plan.Deliverable;
        var start = _app.Calendar.ToLocal(plan.StartAt);
        var deadline = _app.Calendar.ToLocal(plan.DeadlineAt);
        StartDateBox.Text = start.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        StartTimeBox.Text = start.ToString("HH:mm", CultureInfo.InvariantCulture);
        DeadlineDateBox.Text = deadline.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        DeadlineTimeBox.Text = deadline.ToString("HH:mm", CultureInfo.InvariantCulture);
        StatusBox.SelectedIndex = (int)plan.Status;

        switch (plan.Urgency)
        {
            case PlanUrgency.Low: LowRadio.IsChecked = true; break;
            case PlanUrgency.Medium: MediumRadio.IsChecked = true; break;
            case PlanUrgency.High: HighRadio.IsChecked = true; break;
            case PlanUrgency.Critical: CriticalRadio.IsChecked = true; break;
        }
    }

    private PlanUrgency SelectedUrgency()
    {
        if (CriticalRadio.IsChecked == true)
            return PlanUrgency.Critical;
        if (HighRadio.IsChecked == true)
            return PlanUrgency.High;
        if (LowRadio.IsChecked == true)
            return PlanUrgency.Low;
        return PlanUrgency.Medium;
    }

    private void Save_Click(object sender, RoutedEventArgs e)
    {
        HideError();
        var title = TitleBox.Text.Trim();
        if (title.Length == 0)
        {
            ShowError("请填写计划名称。", TitleBox);
            return;
        }

        if (!TryReadLocalTime(StartDateBox, StartTimeBox, "开始时间", out var startUtc) ||
            !TryReadLocalTime(DeadlineDateBox, DeadlineTimeBox, "截止时间", out var deadlineUtc))
            return;

        if (deadlineUtc < startUtc)
        {
            ShowError("截止时间不能早于开始时间。", DeadlineDateBox);
            return;
        }

        var now = DateTimeOffset.UtcNow;
        var plan = _editing?.Clone() ?? new WorkPlan
        {
            Id = Guid.NewGuid(),
            CreatedAt = now,
            Extra = new Dictionary<string, string>(),
        };

        var status = (WorkPlanStatus)Math.Clamp(StatusBox.SelectedIndex, 0, 3);
        plan.Title = title;
        plan.Objective = ObjectiveBox.Text.Trim();
        plan.Deliverable = DeliverableBox.Text.Trim();
        plan.StartAt = startUtc;
        plan.DeadlineAt = deadlineUtc;
        plan.Urgency = SelectedUrgency();
        plan.Status = status;
        plan.UpdatedAt = now;

        if (status == WorkPlanStatus.Completed)
        {
            plan.CompletedAt = _editing?.Status == WorkPlanStatus.Completed && _editing.CompletedAt is not null
                ? _editing.CompletedAt
                : now;
        }
        else
        {
            plan.CompletedAt = null;
        }

        plan.Normalize();
        ResultPlan = plan;
        DialogResult = true;
    }

    private bool TryReadLocalTime(TextBox dateBox, TextBox timeBox, string fieldName, out DateTimeOffset utc)
    {
        utc = default;
        if (!DateOnly.TryParseExact(
                dateBox.Text.Trim(),
                DateFormats,
                CultureInfo.InvariantCulture,
                DateTimeStyles.None,
                out var date))
        {
            ShowError($"{fieldName}的日期格式无效，请使用 yyyy-MM-dd，例如 2026-12-23。", dateBox);
            return false;
        }

        if (!TimeOnly.TryParseExact(
                timeBox.Text.Trim(),
                TimeFormats,
                CultureInfo.InvariantCulture,
                DateTimeStyles.None,
                out var time))
        {
            ShowError($"{fieldName}的时刻格式无效，请使用 24 小时制 HH:mm，例如 09:30。", timeBox);
            return false;
        }

        var local = date.ToDateTime(time, DateTimeKind.Unspecified);
        utc = _app.Calendar.ToUtc(local);
        return true;
    }

    private void ShowError(string message, Control focusControl)
    {
        ErrorText.Text = message;
        ErrorPanel.Visibility = Visibility.Visible;
        focusControl.Focus();
    }

    private void HideError()
    {
        ErrorPanel.Visibility = Visibility.Collapsed;
        ErrorText.Text = string.Empty;
    }

    private void DialogClose_Click(object sender, RoutedEventArgs e) => Close();
}
