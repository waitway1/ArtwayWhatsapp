import { useEffect, useMemo, useState } from "react";
import { BulkCampaignPage } from "./BulkCampaignPage";
import { Btn, Eyebrow, Field, Modal } from "./ui";
import type {
  Customer, CustomerDraft, CustomerGroupAction, CustomerImportResult,
  CustomerImportSelection, WhatsAppAccount,
} from "./api";

interface Props {
  customers: Customer[];
  accounts: WhatsAppAccount[];
  activeId: string | null;
  loading: boolean;
  onCustomers: (items: Customer[]) => void;
  onChat: (accountId: string) => void;
}

const statusText: Record<string, string> = {
  new: "未联系", contacted: "已联系", replied: "已回复", won: "已成交", archived: "已归档",
};
const PAGE_SIZE = 100;

export function CustomerPage({ customers, accounts, activeId, loading, onCustomers, onChat }: Props) {
  const [bulkOpen, setBulkOpen] = useState(false);
  const [modelFilter, setModelFilter] = useState<string | null>(null);
  const [savedGroups, setSavedGroups] = useState<string[]>([]);
  const [groupAction, setGroupAction] = useState<CustomerGroupAction | null>(null);
  const [groupName, setGroupName] = useState("");
  const [groupError, setGroupError] = useState("");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<CustomerDraft>({ name: "", country: "" });
  const [accountId, setAccountId] = useState(activeId || accounts[0]?.id || "");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [contactOpen, setContactOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [pageIndex, setPageIndex] = useState(0);

  const selected = customers.find((item) => item.id === selectedId);
  const models = useMemo(
    () => [...new Set([...savedGroups, ...customers.flatMap((item) => item.models || [])])]
      .filter((model) => model !== "未分类").sort(),
    [customers, savedGroups],
  );
  const activeModel = modelFilter === null ? models[0] || "" : models.includes(modelFilter) ? modelFilter : "";
  const filtered = useMemo(() => customers.filter((item) =>
    (!activeModel || item.models?.includes(activeModel)) &&
    `${item.name} ${item.country} ${item.phone || ""} ${item.contact || ""} ${item.notes || ""}`
      .toLocaleLowerCase().includes(query.toLocaleLowerCase().trim()),
  ), [customers, query, activeModel]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safeIndex = Math.min(pageIndex, pageCount - 1);
  const visible = useMemo(() => filtered.slice(safeIndex * PAGE_SIZE, (safeIndex + 1) * PAGE_SIZE),
    [filtered, safeIndex]);

  useEffect(() => { setPageIndex(0); }, [query, activeModel]);

  useEffect(() => {
    let cancelled = false;
    void window.artway.listCustomerGroups().then((groups) => {
      if (!cancelled) setSavedGroups(groups);
    }).catch((reason) => {
      if (!cancelled) setError(reason instanceof Error ? reason.message : "无法载入分组。");
    });
    return () => { cancelled = true; };
  }, [customers]);

  useEffect(() => {
    setDraft(selected ? {
      models: selected.models || [], name: selected.name, country: selected.country,
      phone: selected.phone || "", status: selected.status || "new",
      notes: selected.notes || "", contact: selected.contact || "",
    } : { name: "", country: "" });
    setError("");
  }, [selected]);

  useEffect(() => {
    if (!accounts.some((item) => item.id === accountId)) setAccountId(activeId || accounts[0]?.id || "");
  }, [accounts, activeId, accountId]);

  const dirty = Boolean(selected && (
    JSON.stringify(draft.models || []) !== JSON.stringify(selected.models || []) ||
    (draft.contact || "") !== (selected.contact || "") || draft.name !== selected.name ||
    draft.country !== selected.country || (draft.phone || "") !== (selected.phone || "") ||
    (draft.status || "new") !== (selected.status || "new") ||
    (draft.notes || "") !== (selected.notes || "")
  ));

  const act = async (action: () => Promise<void>) => {
    setBusy(true); setError(""); setNotice("");
    try { await action(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "操作失败，请重试。"); }
    finally { setBusy(false); }
  };
  const selectGroup = (group: string) => { setModelFilter(group); setSelectedId(null); };
  const openGroupAction = (action: CustomerGroupAction) => {
    setGroupError(""); setGroupAction(action);
    setGroupName(action.type === "rename" ? action.name : "");
  };
  const saveGroup = async () => {
    if (!groupAction || busy) return;
    const action: CustomerGroupAction = groupAction.type === "create"
      ? { type: "create", name: groupName }
      : groupAction.type === "rename" ? { type: "rename", group: groupAction.group, name: groupName } : groupAction;
    setBusy(true); setGroupError(""); setNotice("");
    try {
      const result = await window.artway.changeCustomerGroup(action);
      setSavedGroups(result.groups);
      onCustomers(result.customers);
      selectGroup(result.name ?? "");
      setGroupAction(null);
      setNotice(action.type === "delete" ? "分组已删除。" : "分组已保存。");
    } catch (reason) {
      setGroupError(reason instanceof Error ? reason.message : "分组操作失败，请重试。");
    } finally { setBusy(false); }
  };

  const metrics = [
    { lab: "客户总数", value: customers.length },
    { lab: "已回复", value: customers.filter((c) => c.status === "replied" || c.status === "won").length },
    { lab: "待核实", value: customers.filter((c) => !c.phone).length },
  ];

  if (bulkOpen) return (
    <BulkCampaignPage candidates={filtered} accounts={accounts} activeId={activeId}
      modelName={activeModel || "全部客户"} onBack={() => setBulkOpen(false)}
      onCustomers={onCustomers} />
  );

  return (
    <div className="page" aria-label="客户管理页面">
      <div className="page-head">
        <Eyebrow>01 / CUSTOMER DIRECTORY</Eyebrow>
        <h1 className="h1">客户管理</h1>
        <p className="lede">导入、检索与维护客户资料，每一次联系都有记录。</p>
      </div>
      <div className="page-actions">
        <Btn onClick={() => setImportOpen(true)} disabled={loading || busy}>导入客户</Btn>
        <Btn variant="primary" disabled={loading || busy || dirty} onClick={() => setBulkOpen(true)}>群发消息</Btn>
      </div>

      {notice && <div className="notice" role="status" style={{ gridColumn: "1/13" }}><span>{notice}</span><button className="btn ghost sm" onClick={() => setNotice("")}>×</button></div>}
      {error && <div className="banner" role="alert" style={{ gridColumn: "1/13" }}><span>{error}</span><button className="btn ghost sm" onClick={() => setError("")}>×</button></div>}

      <div className="metrics">
        {metrics.map((m) => <div className="metric" key={m.lab}><span className="lab">{m.lab}</span><strong>{m.value.toLocaleString()}</strong></div>)}
      </div>

      <div className="model-tabs" aria-label="客户分组">
        <button className={!activeModel ? "on" : ""} aria-pressed={!activeModel} onClick={() => selectGroup("")}>全部客户</button>
        {models.map((model) => (
          <button key={model} className={activeModel === model ? "on" : ""} aria-pressed={activeModel === model}
            onClick={() => selectGroup(model)}>
            {model} <span className="muted">{customers.filter((c) => c.models?.includes(model)).length}</span>
          </button>
        ))}
        <button disabled={loading || busy || dirty} onClick={() => openGroupAction({ type: "create", name: "" })}>＋ 新建分组</button>
        {activeModel && <>
          <button disabled={loading || busy || dirty} onClick={() => openGroupAction({ type: "rename", group: activeModel, name: activeModel })}>重命名</button>
          <button disabled={loading || busy || dirty} onClick={() => openGroupAction({ type: "delete", group: activeModel })}>删除分组</button>
        </>}
      </div>

      <div className="filters">
        <div className="search grow">
          <span>⌕</span>
          <input aria-label="搜索客户" placeholder="搜索客户、联系人、号码或备注" value={query}
            onChange={(e) => setQuery(e.target.value)} />
        </div>
        <select className="select" style={{ width: 180, minHeight: 32, height: 32 }} aria-label="会话账号"
          value={accountId} onChange={(e) => setAccountId(e.target.value)}>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <span className="count">{filtered.length} / {customers.length}</span>
        <Btn size="sm" disabled={busy} onClick={() => void act(async () => {
          const result = await window.artway.downloadCustomerTemplate();
          if (!result.cancelled) setNotice("模板已保存：按 A 名称 / B 国家 / C 号码 填写后导入。");
        })}>下载模板</Btn>
        <Btn size="sm" disabled={busy || customers.length === 0} onClick={() => void act(async () => {
          const result = await window.artway.exportCustomers();
          if (!result.cancelled) setNotice(`已导出 ${result.count} 位客户：${result.filePath}`);
        })}>导出客户</Btn>
      </div>

      <div className="workbench">
        <div className="wb-table">
          {loading ? <div className="note" style={{ padding: 24 }}>正在载入客户…</div>
            : customers.length === 0 ? <div className="note" style={{ padding: 24 }}>
                还没有客户。点击「下载模板」填写资料，再用「导入客户」上传 Excel。</div>
            : filtered.length === 0 ? <div className="note" style={{ padding: 24 }}>
                没有匹配的客户。<button className="btn ghost sm" onClick={() => setQuery("")}>清除筛选</button></div>
            : <>
              <table>
                <colgroup><col style={{ width: "30%" }} /><col style={{ width: "14%" }} /><col style={{ width: "22%" }} /><col style={{ width: "16%" }} /><col style={{ width: "18%" }} /></colgroup>
                <thead><tr><th>客户名称</th><th>国家</th><th>WhatsApp</th><th>联系次数</th><th>状态</th></tr></thead>
                <tbody>
                  {visible.map((item) => (
                    <tr key={item.id} className={selectedId === item.id ? "sel" : ""} tabIndex={0}
                      aria-selected={selectedId === item.id}
                      onClick={() => setSelectedId(item.id)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setSelectedId(item.id); }
                      }}>
                      <td><b>{item.name}</b></td>
                      <td>{item.country || "—"}</td>
                      <td className="num">{item.phone ? `+${item.phone}` : <span className="muted">未填写</span>}</td>
                      <td className="num">{item.contactHistory?.length || 0} 次</td>
                      <td><span className={`tag ${item.status === "replied" || item.status === "won" ? "hot" : ""}`}>{statusText[item.status || "new"]}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {pageCount > 1 && <div className="pager">
                <span className="note num">{safeIndex * PAGE_SIZE + 1}–{Math.min((safeIndex + 1) * PAGE_SIZE, filtered.length)} / {filtered.length}</span>
                <div className="pager-actions">
                  <Btn size="sm" disabled={safeIndex === 0} onClick={() => setPageIndex(safeIndex - 1)}>← 上一页</Btn>
                  <span className="num">{safeIndex + 1} / {pageCount}</span>
                  <Btn size="sm" disabled={safeIndex >= pageCount - 1} onClick={() => setPageIndex(safeIndex + 1)}>下一页 →</Btn>
                </div>
              </div>}
            </>}
        </div>
        <div className="wb-detail">
          {!selected ? <>
            <div className="detail-idx">—</div>
            <h3 className="h3" style={{ marginTop: 8 }}>客户详情</h3>
            <p className="note" style={{ marginTop: 8 }}>在左侧表格选择一位客户，查看并编辑资料、记录联系、打开 WhatsApp 会话。</p>
          </> : <>
            <div className="detail-idx num">{String(filtered.findIndex((c) => c.id === selected.id) + 1).padStart(2, "0")}</div>
            <h3 className="h3" style={{ marginTop: 8 }}>{selected.name}</h3>
            <p className="note">{selected.country} · {selected.models?.join(" / ") || "未分类"}</p>

            <div className="form-grid two">
              <Field label="客户名称"><input className="input" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></Field>
              <Field label="国家"><input className="input" value={draft.country} onChange={(e) => setDraft({ ...draft, country: e.target.value })} /></Field>
              <Field label="WhatsApp 号码"><input className="input num" value={draft.phone || ""} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} /></Field>
              <Field label="邮箱 / 联系人"><input className="input" value={draft.contact || ""} onChange={(e) => setDraft({ ...draft, contact: e.target.value })} /></Field>
              <Field label="状态">
                <select className="select" value={draft.status || "new"} onChange={(e) => setDraft({ ...draft, status: e.target.value as CustomerDraft["status"] })}>
                  {Object.entries(statusText).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Field>
              <Field label="车型 / 分组"><input className="input" value={(draft.models || []).join(", ")} placeholder="逗号分隔"
                onChange={(e) => setDraft({ ...draft, models: e.target.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean) })} /></Field>
            </div>
            <div className="form-grid">
              <Field label="备注"><textarea className="textarea" style={{ minHeight: 80 }} value={draft.notes || ""}
                onChange={(e) => setDraft({ ...draft, notes: e.target.value })} /></Field>
            </div>

            <div className="detail-actions">
              <Btn variant="primary" disabled={busy || !dirty} onClick={() => void act(async () => {
                onCustomers(await window.artway.updateCustomer(selected.id, draft));
                setNotice("客户资料已保存。");
              })}>保存修改</Btn>
              <Btn disabled={busy} onClick={() => setContactOpen(true)}>记录一次联系</Btn>
              <Btn disabled={busy || !selected.phone || !accountId || dirty} onClick={() => void act(async () => {
                await window.artway.openCustomerChat(selected.id, accountId);
                onChat(accountId);
              })}>打开 WhatsApp 会话</Btn>
              <Btn variant="ghost" size="sm" disabled={busy} onClick={() => setDeleteOpen(true)}>删除客户</Btn>
              <p className="note">{dirty ? "有未保存的修改。" : "在选定账号内打开会话，消息由你确认发送。"}</p>
            </div>

            <div className="dhist">
              <div className="lab">CONTACT HISTORY / 联系日期</div>
              {(selected.contactHistory || []).length === 0
                ? <p className="note">暂无联系记录</p>
                : [...(selected.contactHistory || [])].reverse().slice(0, 12).map((h) => <p key={h.id}>{h.date}</p>)}
            </div>
          </>}
        </div>
      </div>

      {contactOpen && <Modal title="记录一次联系？" eyebrow="CONTACT" onClose={() => setContactOpen(false)}
        footer={<><Btn onClick={() => setContactOpen(false)}>取消</Btn><Btn variant="primary" onClick={() => {
          void act(async () => { if (selected) { onCustomers(await window.artway.recordCustomerContact(selected.id)); setNotice("已记录今天的联系。"); } });
          setContactOpen(false);
        }}>确认记录</Btn></>}>
        <p className="lede">为「{selected?.name}」增加 1 次联系，日期记录为今天。</p>
      </Modal>}

      {deleteOpen && <Modal title="删除客户？" eyebrow="DELETE" onClose={() => setDeleteOpen(false)}
        footer={<><Btn onClick={() => setDeleteOpen(false)}>取消</Btn><Btn variant="primary" onClick={() => {
          void act(async () => { if (selected) { onCustomers(await window.artway.removeCustomer(selected.id)); setSelectedId(null); setNotice("客户已删除。"); } });
          setDeleteOpen(false);
        }}>确认删除</Btn></>}>
        <p className="lede">将删除「{selected?.name}」的本地资料，并在后续导入中自动跳过该客户。WhatsApp 聊天记录不受影响。</p>
      </Modal>}

      {groupAction && <Modal
        title={groupAction.type === "create" ? "新建分组" : groupAction.type === "rename" ? "重命名分组" : "删除分组"}
        eyebrow="GROUP" onClose={() => setGroupAction(null)}
        footer={<><Btn onClick={() => setGroupAction(null)}>取消</Btn><Btn variant="primary" disabled={busy} onClick={() => void saveGroup()}>确认</Btn></>}>
        {groupAction.type === "delete"
          ? <p className="lede">将删除分组「{groupAction.group}」。客户资料不会被删除，只会移除该分组标记。</p>
          : <Field label="分组名称"><input className="input" autoFocus value={groupName} onChange={(e) => setGroupName(e.target.value)} /></Field>}
        {groupError && <p className="hot">{groupError}</p>}
      </Modal>}

      <ImportDialog open={importOpen} onClose={() => setImportOpen(false)} customers={customers}
        models={models} onImported={(items) => { onCustomers(items); setImportOpen(false); }} />
    </div>
  );
}

function ImportDialog({ open, onClose, customers, models, onImported }: {
  open: boolean; onClose: () => void; customers: Customer[]; models: string[];
  onImported: (items: Customer[]) => void;
}) {
  const [preview, setPreview] = useState<CustomerImportSelection | null>(null);
  const [model, setModel] = useState("");
  const [quantity, setQuantity] = useState("");
  const [report, setReport] = useState<CustomerImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => { if (!open) { setPreview(null); setReport(null); setError(""); setModel(""); setQuantity(""); } }, [open]);
  if (!open) return null;

  const choose = async () => {
    setBusy(true); setError("");
    try {
      const result = await window.artway.selectCustomerExcel();
      if (!result.cancelled) setPreview(result);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "无法读取 Excel。"); }
    finally { setBusy(false); }
  };
  const doImport = async () => {
    if (!preview?.token) return;
    setBusy(true); setError("");
    try {
      const limit = quantity.trim() ? Number(quantity) : undefined;
      const result = await window.artway.importCustomers(preview.token, model.trim(), limit);
      setReport(result);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "导入失败，请重试。"); }
    finally { setBusy(false); }
  };

  return (
    <Modal title="导入客户" eyebrow="02 / IMPORT" wide onClose={onClose}
      footer={<>
        {report && <Btn onClick={() => { onImported(report.customers); }} variant="primary">完成</Btn>}
        {!report && <Btn variant="primary" disabled={busy || !preview?.token} onClick={() => void doImport()}>开始导入</Btn>}
        <Btn onClick={onClose}>关闭</Btn>
      </>}>
      <div className="bulk-two">
        <Field label="归入分组 / 车型">
          <input className="input" list="group-options" value={model} placeholder="留空则记为未分类"
            onChange={(e) => setModel(e.target.value)} />
          <datalist id="group-options">{models.map((m) => <option key={m} value={m} />)}</datalist>
        </Field>
        <Field label="导入条数（留空为全部）"><input className="input num" value={quantity} placeholder="例如 50"
          onChange={(e) => setQuantity(e.target.value)} /></Field>
      </div>
      <div className="bulk-tools">
        <Btn disabled={busy} onClick={() => void choose()}>选择 Excel 文件</Btn>
        <span className="note">A 客户名 · B 国家 · C 邮箱 · H 网址；自动按邮箱 + 域名去重</span>
      </div>
      {preview && <div className="blk-list">
        <div><span>文件</span><span>{preview.fileName || "—"}</span></div>
        <div><span>工作表</span><span>{preview.sheetName || "—"}</span></div>
        <div><span>候选客户</span><span>{preview.candidateCount ?? 0}</span></div>
        <div><span>无效行</span><span>{preview.invalidRows ?? 0}</span></div>
      </div>}
      {preview?.customers && preview.customers.length > 0 && <div className="modal-list">
        {preview.customers.slice(0, 8).map((item, index) => (
          <div key={index}><span>{String(index + 1).padStart(2, "0")}</span><span>{item.name} · {item.country}</span></div>
        ))}
        {(preview.customers.length > 8) && <p className="note">仅预览前 8 条，共 {preview.customers.length} 条。</p>}
      </div>}
      {report && <div className="blk-list">
        <div><span>新建</span><span>{report.created}</span></div>
        <div><span>跳过重复</span><span>{report.skippedDuplicate}</span></div>
        <div><span>无效行</span><span>{report.invalidRows}</span></div>
        <div><span>库中客户总数</span><span>{report.customers.length}</span></div>
        {report.markError && <p className="note">标记提示：{report.markError}</p>}
      </div>}
      {error && <p className="hot">{error}</p>}
      <p className="note">当前库中已有 {customers.length} 位客户。</p>
    </Modal>
  );
}
