import { useCallback, useEffect, useRef, useState } from "react";
import { CustomerPage } from "./CustomerPage";
import { Btn, Eyebrow, Field, Modal, Skeleton, Empty } from "./ui";
import type {
  AccountRuntimeStatus, AccountStatusEvent, BrowserBounds, Customer,
  ProfileRegion, WhatsAppAccount,
} from "./api";
import markLight from "./assets/artway-mark-light.png";

const regionOptions: Array<{ value: ProfileRegion; label: string }> = [
  { value: "local", label: "跟随系统" },
  { value: "zh-CN", label: "简体中文 / 中国" },
  { value: "en-US", label: "English / US" },
  { value: "en-GB", label: "English / UK" },
  { value: "de-DE", label: "Deutsch / DE" },
];
const statusLabels: Record<AccountRuntimeStatus, string> = {
  idle: "待打开", loading: "正在载入", ready: "已连接", error: "连接异常",
};

function initials(name: string) {
  return name.trim().slice(0, 2).toUpperCase() || "WA";
}

export function App() {
  const [accounts, setAccounts] = useState<WhatsAppAccount[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [statuses, setStatuses] = useState<Record<string, AccountRuntimeStatus>>({});
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [page, setPage] = useState<"accounts" | "customers">("accounts");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [profileOpen, setProfileOpen] = useState(false);
  const [proxyAddress, setProxyAddress] = useState("");
  const [proxyError, setProxyError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<WhatsAppAccount | null>(null);
  const [renameTarget, setRenameTarget] = useState<WhatsAppAccount | null>(null);
  const [busy, setBusy] = useState(false);
  const browserHostRef = useRef<HTMLDivElement>(null);
  const autoCollapsedRef = useRef(false);
  const preferredOpenRef = useRef(true);

  const activeAccount = accounts.find((a) => a.id === activeId) ?? null;
  const reportError = useCallback((reason: unknown) => {
    setError(reason instanceof Error ? reason.message : "操作没有完成，请重试。");
  }, []);

  const openProfile = () => {
    setProxyAddress("");
    setProxyError("");
    setProfileOpen(true);
  };

  const saveProxy = async (address: string) => {
    if (!activeAccount) return;
    setBusy(true);
    setError(null);
    setProxyError("");
    try {
      const account = await window.artway.setAccountProxy(activeAccount.id, address);
      setAccounts((current) => current.map((item) => item.id === account.id ? account : item));
      setProxyAddress("");
      setProfileOpen(false);
      setNotice(account.proxyEnabled ? "动态代理已保存，正在重新连接。" : "已恢复使用系统网络。");
    } catch (reason) {
      setProxyError(reason instanceof Error ? reason.message.replace(/^.*?Error: /, "") : "代理设置保存失败。");
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    void Promise.all([window.artway.listAccounts(), window.artway.listCustomers()])
      .then(([items, customerItems]) => {
        if (cancelled) return;
        setAccounts(items); setCustomers(customerItems);
        setActiveId(items[0]?.id ?? null);
      })
      .catch(reportError)
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [reportError]);

  useEffect(() => {
    return window.artway.onAccountStatus((event: AccountStatusEvent) => {
      setStatuses((current) => ({ ...current, [event.accountId]: event.status }));
      if (event.status === "error" && event.detail) setError(event.detail);
    });
  }, []);

  useEffect(() => {
    const refresh = () => {
      void window.artway.listCustomers().then(setCustomers).catch(reportError);
    };
    const unsubscribe = window.artway.onCampaignUpdate((job) => {
      if (job.rows.some((row) => row.status === "succeeded" && row.contactRecorded)) refresh();
    });
    if (page === "customers") refresh();
    return () => unsubscribe();
  }, [page, reportError]);

  useEffect(() => {
    if (!activeId) { void window.artway.setBrowserVisible(false); return; }
    void window.artway.activateAccount(activeId).catch(reportError);
  }, [activeId, reportError]);

  const dialogOpen = addOpen || profileOpen || Boolean(deleteTarget) || Boolean(renameTarget);
  useEffect(() => {
    void window.artway.setBrowserVisible(Boolean(activeId) && page === "accounts" && !dialogOpen);
  }, [activeId, page, dialogOpen]);

  // 手动折叠/展开会写入本地设置，重启后沿用
  const setSidebar = useCallback((open: boolean) => {
    preferredOpenRef.current = open;
    setSidebarOpen(open);
    void window.artway.setSettings({ sidebarOpen: open }).catch(() => {});
  }, []);

  // 侧栏占比超过约 1/4 时自动收起；窗口尺寸恢复后回到用户偏好
  useEffect(() => {
    let live = true;
    const apply = () => {
      const narrow = window.innerWidth < 1120;
      if (narrow && !autoCollapsedRef.current) {
        autoCollapsedRef.current = true;
        setSidebarOpen(false);
      } else if (!narrow && autoCollapsedRef.current) {
        autoCollapsedRef.current = false;
        setSidebarOpen(preferredOpenRef.current);
      }
    };
    const observer = new ResizeObserver(apply);
    observer.observe(document.documentElement);
    window.addEventListener("resize", apply);
    void window.artway.getSettings().then((settings) => {
      if (!live) return;
      if (typeof settings?.sidebarOpen === "boolean") {
        preferredOpenRef.current = settings.sidebarOpen;
        setSidebarOpen(settings.sidebarOpen);
      }
      apply();
    }).catch(() => apply());
    return () => { live = false; observer.disconnect(); window.removeEventListener("resize", apply); };
  }, []);

  useEffect(() => {
    const host = browserHostRef.current;
    if (!host) return;
    const updateBounds = () => {
      const rect = host.getBoundingClientRect();
      const bounds: BrowserBounds = {
        x: Math.round(rect.x), y: Math.round(rect.y),
        width: Math.max(0, Math.round(rect.width)), height: Math.max(0, Math.round(rect.height)),
      };
      if (!bounds.width || !bounds.height) return;
      void window.artway.setBrowserBounds(bounds);
    };
    const observer = new ResizeObserver(updateBounds);
    observer.observe(host);
    updateBounds();
    return () => observer.disconnect();
  }, [sidebarOpen, activeId, page]);

  const handleCreate = async (name: string, region: ProfileRegion) => {
    setBusy(true); setError(null);
    try {
      const account = await window.artway.createAccount({ name, region });
      setAccounts((current) => [...current, account]);
      setActiveId(account.id); setPage("accounts"); setAddOpen(false);
      setNotice(`账号「${account.name}」已创建，请在右侧扫码登录 WhatsApp。`);
    } catch (reason) { reportError(reason); }
    finally { setBusy(false); }
  };
  const handleRename = async (name: string) => {
    if (!renameTarget) return;
    setBusy(true); setError(null);
    try {
      const updated = await window.artway.renameAccount({ id: renameTarget.id, name });
      setAccounts((current) => current.map((a) => a.id === updated.id ? updated : a));
      setRenameTarget(null); setNotice("账号名称已更新。");
    } catch (reason) { reportError(reason); }
    finally { setBusy(false); }
  };
  const handleDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true); setError(null);
    try {
      await window.artway.removeAccount(deleteTarget.id);
      const next = accounts.filter((a) => a.id !== deleteTarget.id);
      setAccounts(next);
      if (activeId === deleteTarget.id) setActiveId(next[0]?.id ?? null);
      setStatuses((current) => { const c = { ...current }; delete c[deleteTarget.id]; return c; });
      setDeleteTarget(null); setNotice("账号档案已删除。");
    } catch (reason) { reportError(reason); }
    finally { setBusy(false); }
  };

  return (
    <main className={`shell ${sidebarOpen ? "" : "closed"}`}>
      <aside className="rail" aria-label="WhatsApp 账号">
        <div className="brand">
          <img className="brand-mark" src={markLight} alt="ARTWAY 图形商标" />
          <div>
            <div className="wordmark">ARTWAY<sup>®</sup></div>
            <div className="tagline">INFINITE POSSIBILITIES</div>
          </div>
        </div>
        <div className="rail-body" role="list">
          <div className="rail-label"><span>ACCOUNTS</span><span>{String(accounts.length).padStart(2, "0")}</span></div>
          {loading && <div className="note" style={{ padding: 8 }}>正在载入…</div>}
          {!loading && accounts.length === 0 && <div className="note" style={{ padding: 8 }}>还没有账号</div>}
          {accounts.map((account) => {
            const status = statuses[account.id] ?? "idle";
            return (
              <div key={account.id} className={`acct ${activeId === account.id ? "is-on" : ""}`} role="listitem">
                <button className="acct-main" type="button" aria-label={`打开 ${account.name}`}
                  aria-current={activeId === account.id ? "page" : undefined}
                  onClick={() => { setPage("accounts"); setActiveId(account.id); }}>
                  <span className="av">{initials(account.name)}</span>
                  <span className="acct-copy">
                    <b>{account.name}</b>
                    <small className={status === "ready" ? "" : "muted"}>{statusLabels[status]}</small>
                  </span>
                  <span className={`dot ${status === "ready" ? "on" : ""}`} />
                </button>
                <div className="acct-tools">
                  <Btn variant="ghost" size="icon" aria-label={`${account.name} 更多操作`} title="重命名 / 删除"
                    onClick={() => setRenameTarget(account)}>⋯</Btn>
                </div>
              </div>
            );
          })}
        </div>
        <div className="rail-foot">
          <Btn variant="ghost" size="icon" aria-label="收起账号栏" title="收起账号栏"
            onClick={() => setSidebar(false)}>‹</Btn>
          <Btn size="sm" variant="primary" onClick={() => setAddOpen(true)}>＋ 添加账号</Btn>
        </div>
      </aside>

      <section className="workspace" aria-label="工作区">
        <header className="toolbar">
          {!sidebarOpen && <button className="reveal" type="button" aria-label="展开账号栏"
            title="展开账号栏" onClick={() => setSidebar(true)}>›</button>}
          <div className="ctx">
            {page === "customers" ? <>客户管理 &nbsp;/&nbsp; <b>{customers.length} 位客户</b></>
              : <>当前账号 &nbsp;/&nbsp; <b>{activeAccount?.name ?? "尚未添加账号"}</b>
                {activeAccount && <> &nbsp;·&nbsp; 独立档案 {activeAccount.fingerprint.profileCode}</>}</>}
          </div>
          <div className="right">
            <span className="status">{page === "accounts" && activeAccount ? statusLabels[statuses[activeAccount.id] ?? "idle"] : ""}</span>
            <Btn size="sm" variant={page === "customers" ? "primary" : "default"}
              onClick={() => setPage(page === "customers" ? "accounts" : "customers")}>
              {page === "customers" ? "返回账号" : "客户管理"}
            </Btn>
            {page === "accounts" && activeAccount && <>
              <Btn size="sm" onClick={openProfile} title="查看浏览器档案">档案</Btn>
              <Btn size="sm" onClick={() => void window.artway.reloadActiveAccount().catch(reportError)} title="刷新 WhatsApp Web">刷新</Btn>
            </>}
          </div>
        </header>

        {error && <div className="banner" role="alert"><span>{error}</span><Btn variant="ghost" size="icon" aria-label="关闭提示" onClick={() => setError(null)}>×</Btn></div>}
        {!error && notice && <div className="notice" role="status"><span>{notice}</span><Btn variant="ghost" size="icon" aria-label="关闭提示" onClick={() => setNotice("")}>×</Btn></div>}

        <div className="stage">
          {loading && <Skeleton />}
          {!loading && page === "accounts" && !activeAccount && (
            <Empty eyebrow="00 / GET STARTED" title="添加你的第一个账号"
              copy="每个账号拥有独立的 Cookie、缓存和站点存储，登录状态互不影响。"
              action={<Btn variant="primary" onClick={() => setAddOpen(true)}>＋ 添加账号</Btn>} />
          )}
          {!loading && page === "customers" && (
            <CustomerPage customers={customers} accounts={accounts} activeId={activeId} loading={loading}
              onCustomers={setCustomers} onChat={(accountId) => { setActiveId(accountId); setPage("accounts"); }} />
          )}
          <div ref={browserHostRef}
            className={activeAccount && page === "accounts" ? "browser-host is-active" : "browser-host"}
            aria-hidden="true" />
        </div>
      </section>

      <AccountFormDialog open={addOpen} title="添加 WhatsApp 账号" confirmLabel="创建并打开" busy={busy}
        onClose={() => setAddOpen(false)} onSubmit={handleCreate} />
      <AccountFormDialog open={Boolean(renameTarget)} title="重命名账号" confirmLabel="保存" busy={busy}
        hideRegion initialName={renameTarget?.name} onClose={() => setRenameTarget(null)}
        onSubmit={handleRename}
        onDelete={() => { if (renameTarget) { setDeleteTarget(renameTarget); setRenameTarget(null); } }} />

      {deleteTarget && <Modal title="删除账号档案" eyebrow="DELETE" onClose={() => setDeleteTarget(null)}
        footer={<><Btn onClick={() => setDeleteTarget(null)}>取消</Btn>
          <Btn variant="primary" disabled={busy} onClick={() => void handleDelete()}>删除档案</Btn></>}>
        <p className="lede">删除「{deleteTarget.name}」会清除这个档案保存的 WhatsApp 登录状态、Cookie 和本地存储。此操作无法撤销。</p>
      </Modal>}

      {profileOpen && activeAccount && <Modal title="浏览器档案" eyebrow="PROFILE" wide onClose={() => { if (!busy) setProfileOpen(false); }}
        footer={<>
          {activeAccount.proxyEnabled && <Btn disabled={busy} onClick={() => void saveProxy("")}>恢复系统网络</Btn>}
          <Btn disabled={busy} onClick={() => setProfileOpen(false)}>关闭</Btn>
          <Btn variant="primary" disabled={busy || !proxyAddress.trim()} onClick={() => void saveProxy(proxyAddress)}>保存代理并重连</Btn>
        </>}>
        <div className="blk-list">
          {([
            ["账号名称", activeAccount.name], ["档案编码", activeAccount.fingerprint.profileCode],
            ["区域设置", activeAccount.region], ["语言", activeAccount.fingerprint.locale],
            ["时区", activeAccount.fingerprint.timezone], ["平台", activeAccount.fingerprint.platform],
            ["创建时间", new Date(activeAccount.createdAt).toLocaleString("zh-CN")],
            ["最近打开", activeAccount.lastOpenedAt ? new Date(activeAccount.lastOpenedAt).toLocaleString("zh-CN") : "—"],
          ] as Array<[string, string]>).map(([k, v]) => <div key={k}><span>{k}</span><span>{v}</span></div>)}
        </div>
        <Field label={activeAccount.proxyEnabled ? "动态代理地址（已配置）" : "动态代理地址（当前使用系统网络）"}>
          <input className="input" type="password" autoComplete="off" spellCheck={false}
            value={proxyAddress} placeholder="http://用户名:密码@主机:端口"
            onChange={(event) => setProxyAddress(event.target.value)} />
        </Field>
        <p className="note">支持 HTTP、HTTPS 和无认证 SOCKS5。填写代理服务商提供的服务器地址。出口 IP 由服务商轮换。</p>
        {proxyError && <p className="hot" role="alert">{proxyError}</p>}
      </Modal>}
    </main>
  );
}

function AccountFormDialog({ open, title, confirmLabel, busy, hideRegion, initialName, onClose, onSubmit, onDelete }: {
  open: boolean; title: string; confirmLabel: string; busy: boolean;
  hideRegion?: boolean; initialName?: string; onDelete?: () => void;
  onClose: () => void; onSubmit: (name: string, region: ProfileRegion) => void;
}) {
  const [name, setName] = useState("");
  const [region, setRegion] = useState<ProfileRegion>("local");
  const [err, setErr] = useState("");
  useEffect(() => { if (open) { setName(initialName ?? ""); setRegion("local"); setErr(""); } }, [open, initialName]);
  if (!open) return null;
  return (
    <Modal title={title} eyebrow="ACCOUNT" onClose={onClose}
      footer={<>
        {onDelete && <Btn variant="ghost" onClick={onDelete} style={{ marginRight: "auto" }}>删除账号档案</Btn>}
        <Btn onClick={onClose}>取消</Btn>
        <Btn variant="primary" disabled={busy || !name.trim()} onClick={() => {
          if (!name.trim()) { setErr("请填写账号名称。"); return; }
          onSubmit(name.trim(), region);
        }}>{confirmLabel}</Btn></>}>
      <Field label="账号名称"><input className="input" autoFocus value={name} placeholder="例如 ARTWAY · UAE"
        onChange={(e) => setName(e.target.value)} /></Field>
      {!hideRegion && <Field label="浏览器区域 / 语言">
        <select className="select" value={region} onChange={(e) => setRegion(e.target.value as ProfileRegion)}>
          {regionOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select></Field>}
      {err && <p className="hot">{err}</p>}
      <Eyebrow>NOTE</Eyebrow>
      <p className="note">创建后会打开独立的 WhatsApp Web 会话，扫码登录一次即可长期保持。</p>
    </Modal>
  );
}
