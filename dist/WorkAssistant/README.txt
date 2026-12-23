工作助手 Work Assistant 1.1.0
===============================

直接双击 WorkAssistant.exe 启动。
本发布包为 Windows x64、依赖框架发布，需要已安装 .NET 10 Desktop Runtime x64。

主要功能
--------
* 时间概览：自动统计每个工作日 06:00 至次日 02:00 内电脑处于唤醒运行状态的时间。
  02:00–06:00 不计时；跨午夜的时间归入开始当天的记录；睡眠、手动暂停和退出期间不计时。
* 工作计划：彩色月历 + 新建/编辑/完成/删除计划；记录开始、截止、紧急程度（低/中/高/紧急，
  四种颜色）、工作目标、交付结果与状态。
* 日程总结：选择周报/月报/季报，通过 OpenCode、DSH、Claude Code 或自定义 CLI Agent
  生成总结；可配置简洁要点、详细复盘或自定义格式；支持复制和导出 Markdown。
* Agent 设置：编辑命令、参数模板、超时与输出解析；可检测命令并测试连接。
* 长时工作提醒：连续工作达到设定间隔后弹出置顶休息提醒，可稍后提醒或重新计算。
* 后台驻留：默认关闭窗口只隐藏到系统托盘并继续计时；托盘右键菜单选择“退出工作助手”才退出。
* 所有数据保存在本机，不上传；生成总结时仅本期的计划快照与汇总工时发送给你选择的 Agent。

数据位置
--------
默认：%LOCALAPPDATA%\WorkAssistant
其中包含 work-data.json、settings.json、plans.json、reports.json、report-format.json、
agents.json、agent-runs\ 和 logs\。若 LocalAppData 不可写，会回退到程序旁的 data\ 目录。
请保持本发布目录中的文件在一起。

Agent 说明
----------
各 Agent 的可用性取决于对应 CLI 是否安装、在 PATH 中、已登录并配置可用模型。
OpenCode 默认模板使用 --pure 与 --model DeepSeek/deepseek-v4-pro；若你的模型不同，
请在“Agent 设置”中修改 --model。详细说明见项目根目录 README.md。
