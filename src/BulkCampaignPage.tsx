import { useEffect, useMemo, useState } from "react";
import { Btn, Eyebrow, Field, Modal } from "./ui";
import type {
  CampaignJob, Customer, MessageAttachment, MessageTemplate, SendStatus, WhatsAppAccount,
} from "./api";

interface Props {
  candidates: Customer[];
  accounts: WhatsAppAccount[];
  activeId: string | null;
  modelName: string;
  onBack: () => void;
  onCustomers: (items: Customer[]) => void;
}

const statuses: Record<SendStatus, string> = {
  pending: "等待发送", sending: "正在发送", succeeded: "发送成功", failed: "发送失败",
  unconfirmed: "待核实", skipped: "已跳过", cancelled: "未发送",
};
const jobLabels: Record<CampaignJob["status"], string> = {
  running: "发送中", paused: "已暂停", completed: "任务完成", cancelled: "已停止", interrupted: "任务中断",
};

function recent(customer: Customer, days: number) {
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  return days > 0 && customer.contactHistory?.some(
    (entry) => (Date.parse(date) - Date.parse(entry.date)) / 86400000 < days,
  );
}

function MessagePreview({ body, attachments }: { body: string; attachments: MessageAttachment[] }) {
  const message = body.trim();
  return (
    <div className="message-preview" role="region" aria-label="聊天消息预览">
      {!message && !attachments.length && <p className="message-preview-empty">输入消息或添加图片、附件后，即可预览。</p>}
      {message && <div className="message-preview-bubble message-preview-text" dir="auto">{message}</div>}
      {attachments.map((attachment) => (
        <div className={`message-preview-bubble message-preview-${attachment.kind}`} key={attachment.id}>
          {attachment.kind === "image" && attachment.previewUrl
            ? <img src={attachment.previewUrl} alt={attachment.name} />
            : <><strong dir="auto">{attachment.name}</strong>
              <small>{attachment.kind === "image" ? "图片 · 无法预览" : "附件"}</small></>}
        </div>
      ))}
    </div>
  );
}

export function BulkCampaignPage({ candidates, accounts, activeId, modelName, onBack, onCustomers }: Props) {
  const [contactCount, setContactCount] = useState("");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [accountId, setAccountId] = useState(activeId || accounts[0]?.id || "");
  const [mode, setMode] = useState<"customers" | "test">("customers");
  const [testPhone, setTestPhone] = useState("");
  const [attachments, setAttachments] = useState<MessageAttachment[]>([]);
  const [body, setBody] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [templateName, setTemplateName] = useState("");
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [jobs, setJobs] = useState<CampaignJob[]>([]);
  const [jobId, setJobId] = useState("");
  const [cooldown, setCooldown] = useState("7");
  const [interval, setInterval] = useState("1");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [deleteTemplate, setDeleteTemplate] = useState(false);

  const mergeJob = (job: CampaignJob) => setJobs((previous) =>
    [job, ...previous.filter((j) => j.id !== job.id)]
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 10));

  useEffect(() => {
    let live = true;
    void window.artway.campaignState().then((state) => {
      if (!live) return;
      setTemplates(state.templates);
      setJobs((previous) => [...previous, ...state.jobs.filter((job) => !previous.some((c) => c.id === job.id))]);
      setJobId((current) => current || state.jobs.find((j) => ["running", "paused"].includes(j.status))?.id || state.jobs[0]?.id || "");
    }).catch((e) => live && setError(e instanceof Error ? e.message : "无法读取群发数据"))
      .finally(() => live && setLoading(false));
    const unsubscribe = window.artway.onCampaignUpdate((job) => {
      if (!live) return;
      mergeJob(job);
      setJobId((current) => current || job.id);
      if (job.rows.some((row) => row.status === "succeeded" && row.contactRecorded)) {
        void window.artway.listCustomers().then((items) => live && onCustomers(items)).catch(() => {});
      }
    });
    return () => { live = false; unsubscribe(); };
  }, [onCustomers]);

  const job = jobs.find((j) => j.id === jobId);
  const activeJob = jobs.find((j) => ["running", "paused"].includes(j.status));
  const locked = Boolean(activeJob);
  const contactCounts = [...new Set(candidates.map((c) => c.contactHistory?.length ?? 0))].sort((a, b) => a - b);
  const filteredCustomers = candidates.filter((c) => contactCount === "" || (c.contactHistory?.length ?? 0) === Number(contactCount));
  const selectable = filteredCustomers.filter((c) =>
    /^[1-9]\d{6,14}$/.test(c.phone || "") && !recent(c, Math.max(7, Number(cooldown) || 7)));
  const eligible = selectable.filter((c) => selected.has(c.id));
  const preview = eligible[0];
  const hasContent = Boolean(body.trim()) || attachments.length > 0;
  const testValid = /^[1-9]\d{6,14}$/.test(testPhone);
  const recipientCount = mode === "test" ? (testValid ? 1 : 0) : eligible.length;
  const sendCount = mode === "test" ? (testValid ? 1 : 0) : eligible.length;
  const settingsValid = mode === "test" || (cooldown !== "" && interval !== "" &&
    Number.isInteger(Number(cooldown)) && Number(cooldown) >= 7 && Number(cooldown) <= 365 &&
    Number.isInteger(Number(interval)) && Number(interval) >= 1 && Number(interval) <= 300);
  const counts = useMemo(() => Object.fromEntries(
    Object.keys(statuses).map((status) => [status, job?.rows.filter((r) => r.status === status).length || 0]),
  ) as Record<SendStatus, number>, [job]);

  const action = async (fn: () => Promise<void>) => {
    setBusy(true); setError(""); setNotice("");
    try { await fn(); }
    catch (e) { setError(e instanceof Error ? e.message : "操作未完成，请重试。"); }
    finally { setBusy(false); }
  };
  const saveTemplate = (asNew = false) => void action(async () => {
    const saved = await window.artway.saveMessageTemplate({
      id: asNew ? undefined : templateId || undefined, name: templateName, body,
      attachmentIds: attachments.map((a) => a.id),
    });
    setTemplates((previous) => [saved, ...previous.filter((t) => t.id !== saved.id)]);
    setTemplateId(saved.id);
    setNotice("消息模板已保存，下次可直接选用。");
  });
  const start = () => void action(async () => {
    const created = await window.artway.startCampaign({
      body, accountId, customerIds: mode === "test" ? [] : eligible.map((c) => c.id),
      ...(mode === "test" ? { testPhone } : {}),
      attachmentIds: attachments.map((a) => a.id),
      cooldownDays: mode === "test" ? 0 : Math.max(7, Number(cooldown)),
      intervalSeconds: mode === "test" ? 0 : Number(interval) * 60,
    });
    mergeJob(created); setJobId(created.id); setConfirm(false);
  });
  const addAttachments = (kind: "image" | "file") => void action(async () => {
    const added = await window.artway.addMessageAttachments(kind);
    if (attachments.length + added.length > 10) throw new Error("最多添加 10 个文件。");
    setAttachments((previous) => [...previous, ...added]);
  });

  return (
    <div className="page" aria-label="WhatsApp 群发工作区">
      <div className="page-head">
        <button className="btn ghost sm" style={{ marginBottom: 8 }} disabled={busy} onClick={onBack}>← 客户列表</button>
        <Eyebrow>02 / BULK CAMPAIGN</Eyebrow>
        <h1 className="h1">模板群发</h1>
        <p className="lede">{modelName} · 选择客户，检查内容，再开始发送。任务可在后台继续运行。</p>
      </div>
      <div className="page-actions"><Btn onClick={onBack}>返回客户列表</Btn></div>
      {error && <div className="banner" role="alert" style={{ gridColumn: "1/13" }}><span>{error}</span><button className="btn ghost sm" onClick={() => setError("")}>×</button></div>}
      {notice && <div className="notice" role="status" style={{ gridColumn: "1/13" }}><span>{notice}</span><button className="btn ghost sm" onClick={() => setNotice("")}>×</button></div>}

      {loading ? <div className="note" style={{ gridColumn: "1/13", padding: 32 }}>正在读取群发数据…</div> : <>
        <div className="bulk-editor">
          <div className="bulk-sec">
            <span className="no">01</span>
            <div className="bd">
              <h3 className="h3">客户与发送账号</h3>
              <div className="bulk-two">
                <Field label="发送账号">
                  <select className="select" value={accountId} disabled={locked} onChange={(e) => setAccountId(e.target.value)}>
                    {!accounts.length && <option value="">请先添加并登录账号</option>}
                    {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </Field>
                <Field label="模式">
                  <select className="select" value={mode} disabled={locked} onChange={(e) => setMode(e.target.value as "customers" | "test")}>
                    <option value="customers">车型客户</option><option value="test">输入号码测试</option>
                  </select>
                </Field>
              </div>
              {mode === "test" ? <div style={{ marginTop: 12 }}>
                <Field label="测试号码（含国际区号，7–15 位纯数字）">
                  <input className="input num" value={testPhone} disabled={locked} placeholder="例如 971505552222"
                    onChange={(e) => setTestPhone(e.target.value.replace(/[\s()+.-]/g, ""))} />
                </Field>
              </div> : <>
                <div className="bulk-tools" style={{ marginTop: 16 }}>
                  <select className="select" style={{ width: 200 }} aria-label="按联系次数筛选" value={contactCount} disabled={locked}
                    onChange={(e) => { setContactCount(e.target.value); setSelected(new Set()); }}>
                    <option value="">全部联系次数</option>
                    {contactCounts.map((count) => <option key={count} value={count}>{count} 次</option>)}
                  </select>
                  <span className="note">预计发送 {eligible.length} / {selectable.length} 位</span>
                  <Btn size="sm" disabled={locked || !selectable.length} onClick={() =>
                    setSelected(eligible.length === selectable.length ? new Set() : new Set(selectable.map((c) => c.id)))}>
                    {eligible.length === selectable.length && selectable.length > 0 ? "取消全选" : "全选可发送客户"}
                  </Btn>
                </div>
                <div className="blk-list" style={{ marginTop: 8, maxHeight: 220, overflow: "auto" }}>
                  {filteredCustomers.length === 0 && <p className="note" style={{ padding: "8px 0" }}>没有符合该联系次数的客户。</p>}
                  {filteredCustomers.map((c) => {
                    const canSelect = selectable.some((item) => item.id === c.id);
                    return <div key={c.id} style={{ gridTemplateColumns: "minmax(0,1fr) auto", alignItems: "center" }}>
                      <label style={{ display: "flex", gap: 8, alignItems: "center", minWidth: 0 }}>
                        <input type="checkbox" disabled={locked || !canSelect} checked={selected.has(c.id)}
                          onChange={(e) => setSelected((previous) => {
                            const next = new Set(previous);
                            if (e.target.checked) next.add(c.id); else next.delete(c.id);
                            return next;
                          })} />
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.name} · {c.country || "国家未填"}</span>
                      </label>
                      <span className="muted">{recent(c, Number(cooldown)) ? "联系未满排除天数" : `${c.contactHistory?.length || 0} 次`}</span>
                    </div>;
                  })}
                </div>
              </>}
            </div>
          </div>

          <div className="bulk-sec">
            <span className="no">02</span>
            <div className="bd">
              <h3 className="h3">消息与模板</h3>
              <div className="bulk-two">
                <Field label="选用模板">
                  <select className="select" value={templateId} disabled={locked} onChange={(e) => {
                    setTemplateId(e.target.value);
                    const t = templates.find((item) => item.id === e.target.value);
                    if (t) {
                      setBody(t.body); setTemplateName(t.name); setAttachments([]);
                      void action(async () => setAttachments(await window.artway.resolveMessageAttachments(t.attachmentIds || [])));
                    } else setTemplateName("");
                  }}>
                    <option value="">自行编写</option>
                    {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </Field>
                <Field label="模板名称"><input className="input" value={templateName} maxLength={60} disabled={locked}
                  placeholder="例如：Defender 初次联系" onChange={(e) => setTemplateName(e.target.value)} /></Field>
              </div>
              <div style={{ marginTop: 12 }}>
                <Field label="消息内容（支持 {{客户名}} / {{国家}} 变量）">
                  <textarea className="textarea" value={body} maxLength={2000} disabled={locked}
                    placeholder="输入要发送的消息，也可以只发送图片或附件。" onChange={(e) => setBody(e.target.value)} />
                </Field>
              </div>
              <div className="bulk-tools" style={{ marginTop: 12 }}>
                <div style={{ display: "flex", gap: 8 }}>
                  <Btn size="sm" disabled={locked || busy || attachments.length >= 10} onClick={() => addAttachments("image")}>添加图片</Btn>
                  <Btn size="sm" disabled={locked || busy || attachments.length >= 10} onClick={() => addAttachments("file")}>添加附件</Btn>
                </div>
                <span className="note">{body.length}/2000 · 最多 10 个文件</span>
              </div>
              {attachments.length > 0 && <div className="attachments">
                {attachments.map((a) => <div className="attachment" key={a.id}>
                  {a.previewUrl ? <img src={a.previewUrl} alt="" style={{ width: 20, height: 20, objectFit: "cover" }} /> : <span>⌁</span>}
                  <span title={a.name}>{a.name}</span>
                  <button aria-label={`移除 ${a.name}`} disabled={locked || busy}
                    onClick={() => setAttachments((p) => p.filter((item) => item.id !== a.id))}>×</button>
                </div>)}
              </div>}
              <div className="bulk-tools" style={{ marginTop: 16 }}>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <Btn size="sm" disabled={busy || locked || !hasContent || !templateName.trim()} onClick={() => saveTemplate()}>保存模板</Btn>
                  {templateId && <>
                    <Btn size="sm" disabled={busy || locked || !hasContent || !templateName.trim()} onClick={() => saveTemplate(true)}>另存为新模板</Btn>
                    <Btn size="sm" variant="ghost" disabled={locked} onClick={() => setDeleteTemplate(true)}>删除模板</Btn>
                  </>}
                </div>
              </div>
            </div>
          </div>

          <div className="bulk-sec">
            <span className="no">03</span>
            <div className="bd">
              <h3 className="h3">发送设置</h3>
              {mode === "test" && <p className="note" style={{ marginBottom: 12 }}>测试模式不受 7 天联系限制或发送间隔限制。</p>}
              <div className="bulk-two">
                <Field label="跳过最近联系过的客户（天，最少 7）">
                  <input className="input num" type="number" min={7} max={365} value={cooldown} disabled={locked || mode === "test"}
                    onChange={(e) => setCooldown(String(Math.min(365, Math.max(7, Math.trunc(Number(e.target.value) || 7)))))} />
                </Field>
                <Field label="每位客户的发送间隔（分钟）">
                  <input className="input num" type="number" min={1} max={300} value={interval} disabled={locked || mode === "test"}
                    onChange={(e) => setInterval(String(Math.min(300, Math.max(1, Math.trunc(Number(e.target.value) || 1)))))} />
                </Field>
              </div>
              <div className="bulk-line" style={{ marginTop: 16, justifyContent: "space-between" }}>
                <span>{mode === "test"
                  ? `测试号码：${testPhone ? "+" + testPhone : "尚未填写"}，仅发送给这一个号码。`
                  : `选中 ${recipientCount} 位，预计发送 ${sendCount} 位。每次最多 200 位。`}</span>
                <Btn variant="primary" disabled={busy || locked || !settingsValid ||
                  (mode === "customers" && eligible.length > 200) || !accountId || !hasContent || !sendCount}
                  onClick={() => setConfirm(true)}>{mode === "test" ? "检查并发送测试" : "检查并开始发送"}</Btn>
              </div>
            </div>
          </div>
        </div>

        <aside className="bulk-aside">
          <Eyebrow>PREVIEW / 消息预览</Eyebrow>
          <div className="blk-big num" style={{ marginTop: 12 }}>{recipientCount}</div>
          <p className="note">待发送号码 · {accounts.find((a) => a.id === accountId)?.name || "尚未选择账号"}</p>
          <p className="note" style={{ marginTop: 12 }}>
            {mode === "test" ? (testPhone ? "+" + testPhone : "测试号码") : preview?.name || "尚未选择客户"}
          </p>
          <MessagePreview body={body} attachments={attachments} />

          <div style={{ marginTop: 32, borderTop: "2px solid var(--rule-strong)", paddingTop: 12 }}>
            <Eyebrow>RESULT / 发送任务</Eyebrow>
            {job && <p className="note" style={{ marginTop: 4 }}>{jobLabels[job.status]} · {job.title}</p>}
            <select className="select" style={{ marginTop: 12 }} aria-label="查看群发记录" value={jobId}
              onChange={(e) => setJobId(e.target.value)}>
              <option value="">尚无任务</option>
              {jobs.map((j) => <option key={j.id} value={j.id}>{j.title} · {new Date(j.createdAt).toLocaleDateString("zh-CN")}</option>)}
            </select>
            {job ? <>
              <div className="blk-list" style={{ marginTop: 16 }}>
                <div><span>成功</span><span>{counts.succeeded}</span></div>
                <div><span>失败</span><span>{counts.failed}</span></div>
                <div><span>待核实</span><span>{counts.unconfirmed}</span></div>
                <div><span>跳过 / 未发送</span><span>{counts.skipped + counts.cancelled}</span></div>
              </div>
              <progress aria-label="群发进度" max={job.rows.length}
                value={job.rows.length - counts.pending - counts.sending}
                style={{ width: "100%", height: 8, marginTop: 12, accentColor: "var(--ink)" }} />
              {["running", "paused"].includes(job.status) && <div style={{ display: "grid", gap: 8, marginTop: 16 }}>
                <Btn size="sm" disabled={busy} onClick={() => void action(async () => {
                  mergeJob(await window.artway.controlCampaign(job.id, job.status === "running" ? "pause" : "resume"));
                })}>{job.status === "running" ? "暂停任务" : "继续发送（优先重试失败）"}</Btn>
                <Btn size="sm" disabled={busy} onClick={() => void action(async () => {
                  mergeJob(await window.artway.controlCampaign(job.id, "cancel"));
                })}>停止任务</Btn>
              </div>}
              {job.status === "completed" && !locked && job.rows.some((row) =>
                !row.resumeRetried && ["failed", "unconfirmed"].includes(row.status)) &&
                <Btn size="sm" style={{ marginTop: 16 }} disabled={busy} onClick={() => void action(async () => {
                  mergeJob(await window.artway.controlCampaign(job.id, "resume"));
                })}>仅重试未完成内容</Btn>}
              <div className="row-list">
                {job.rows.map((row) => <div key={row.id}>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{row.name}</span>
                  <span className={`st ${row.status}`}>{statuses[row.status]}</span>
                </div>)}
              </div>
            </> : <p className="note" style={{ marginTop: 12 }}>任务开始后，这里会逐位显示发送结果。</p>}
            <p className="note" style={{ marginTop: 16 }}>失败、待核实均不增加联系次数，也不会自动重发。</p>
          </div>
        </aside>
      </>}

      {confirm && <Modal title={mode === "test" ? "确认发送测试" : "确认开始群发"} eyebrow="CONFIRM" onClose={() => setConfirm(false)}
        footer={<><Btn disabled={busy} onClick={() => setConfirm(false)}>返回检查</Btn>
          <Btn variant="primary" disabled={busy} onClick={start}>{mode === "test" ? "确认发送到测试号码" : "确认开始发送"}</Btn></>}>
        <p className="lede">发送账号：{accounts.find((a) => a.id === accountId)?.name}</p>
        <p className="lede">{mode === "test" ? `只发送到测试号码 +${testPhone}`
          : `选中 ${recipientCount} 位客户，预计发送 ${sendCount} 位；其余按设置跳过。`}</p>
        <MessagePreview body={body} attachments={attachments} />
        <p className="hot">消息会实际发送。仅成功记录联系，失败或待核实不计数。</p>
      </Modal>}

      {deleteTemplate && <Modal title="删除消息模板？" eyebrow="TEMPLATE" onClose={() => setDeleteTemplate(false)}
        footer={<><Btn onClick={() => setDeleteTemplate(false)}>取消</Btn>
          <Btn variant="primary" disabled={busy} onClick={() => void action(async () => {
            const state = await window.artway.removeMessageTemplate(templateId);
            setTemplates(state.templates); setTemplateId(""); setDeleteTemplate(false); setNotice("模板已删除。");
          })}>删除模板</Btn></>}>
        <p className="lede">只删除保存的模板，已经创建的任务记录会保留。</p>
      </Modal>}
    </div>
  );
}
