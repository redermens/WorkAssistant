using Drawing = System.Drawing;
using Forms = System.Windows.Forms;

namespace WorkAssistant.App.Services;

/// <summary>Owns the Windows notification-area icon and its context menu.</summary>
public sealed class TrayService : IDisposable
{
    private readonly Forms.NotifyIcon _notifyIcon;
    private readonly Forms.ContextMenuStrip _menu;
    private readonly Forms.ToolStripMenuItem _statusItem;
    private readonly Forms.ToolStripMenuItem _pauseItem;
    private readonly Drawing.Icon _icon;
    private bool _disposed;

    public TrayService()
    {
        _icon = Drawing.Icon.ExtractAssociatedIcon(Environment.ProcessPath ?? string.Empty)
            ?? Drawing.SystemIcons.Application;

        _menu = new Forms.ContextMenuStrip
        {
            ShowImageMargin = false,
            ShowCheckMargin = false,
            Font = new Drawing.Font("Microsoft YaHei UI", 9F),
        };

        _statusItem = new Forms.ToolStripMenuItem("状态：正在计时") { Enabled = false };
        _pauseItem = new Forms.ToolStripMenuItem("暂停计时");
        var openItem = new Forms.ToolStripMenuItem("打开工作助手");
        var exitItem = new Forms.ToolStripMenuItem("退出工作助手");

        openItem.Click += (_, _) => OpenRequested?.Invoke();
        _pauseItem.Click += (_, _) => TogglePauseRequested?.Invoke();
        exitItem.Click += (_, _) => ExitRequested?.Invoke();

        _menu.Items.AddRange(new Forms.ToolStripItem[]
        {
            _statusItem,
            openItem,
            _pauseItem,
            new Forms.ToolStripSeparator(),
            exitItem,
        });

        _notifyIcon = new Forms.NotifyIcon
        {
            Icon = _icon,
            Text = "工作助手 · 正在计时",
            ContextMenuStrip = _menu,
            Visible = true,
        };
        _notifyIcon.DoubleClick += (_, _) => OpenRequested?.Invoke();
    }

    public event Action? OpenRequested;
    public event Action? TogglePauseRequested;
    public event Action? ExitRequested;

    public void UpdateStatus(string statusText, bool manuallyPaused)
    {
        if (_disposed)
            return;
        _statusItem.Text = $"状态：{statusText}";
        _pauseItem.Text = manuallyPaused ? "继续计时" : "暂停计时";
        var text = $"工作助手 · {statusText}";
        _notifyIcon.Text = text.Length <= 63 ? text : text[..63];
    }

    public void ShowCloseReminder()
    {
        if (_disposed)
            return;
        _notifyIcon.ShowBalloonTip(
            3500,
            "工作助手仍在后台计时",
            "关闭窗口不会停止计时。右键托盘图标可以暂停或退出。",
            Forms.ToolTipIcon.Info);
    }

    public void Dispose()
    {
        if (_disposed)
            return;
        _disposed = true;
        _notifyIcon.Visible = false;
        _notifyIcon.Dispose();
        _menu.Dispose();
        _icon.Dispose();
    }
}

