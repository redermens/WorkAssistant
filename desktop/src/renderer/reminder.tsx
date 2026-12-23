import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BellRing, Clock3, X } from 'lucide-react';
import type { ReminderPayload } from '../shared/types';
import { getApi } from './api';

function ReminderApp() {
  const api = getApi();
  const [payload, setPayload] = useState<ReminderPayload | null>(null);
  useEffect(() => { void api.getReminderPayload().then(setPayload); }, [api]);
  if (!payload) return null;
  const minutes = Math.max(1, payload.minutes);
  return (
    <div className="reminder-shell">
      <div className="reminder-drag" />
      <button className="reminder-close" aria-label="关闭并重新开始计时" onClick={() => void api.reminderRespond(false)}><X size={15} /></button>
      <div className="reminder-head">
        <div className="clock-badge"><Clock3 size={25} /></div>
        <div><h1>该休息一下了</h1><div className="worked-line">你已经连续工作 {minutes} 分钟</div></div>
      </div>
      <p className="reminder-copy">站起来活动一下，看看远处，让眼睛和肩颈放松几分钟。计时会在后台继续，短暂离开不会丢失记录。</p>
      <div className="reminder-footer">
        <span>工作再忙，也值得休息片刻</span>
        <div className="reminder-actions">
          <button className="rbtn secondary" onClick={() => void api.reminderRespond(true)}>稍后提醒（{payload.snoozeMinutes} 分钟）</button>
          <button className="rbtn primary" onClick={() => void api.reminderRespond(false)}>知道了，开始休息</button>
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<ReminderApp />);
