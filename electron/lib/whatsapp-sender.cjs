// The adapter operates only on the selected account's WhatsApp view. It never
// treats inserting text, clicking Send, or an unacknowledged clock as success.
class InvalidRecipientError extends Error {
  constructor() { super('WhatsApp 确认号码无效或未注册，已跳过。'); }
}
class UnverifiedDirectoryRecipientError extends Error {}
function inspectChat(phone, body = '', before = [], attachment = null, binding = null, dismissInvalid = false) {
  const root = document.querySelector('#main');
  const composer = root?.querySelector('footer [contenteditable="true"][role="textbox"]');
  const invalidDialog = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], [aria-modal="true"], [data-animate-modal-popup="true"]')]
    .find(node => node.getClientRects().length && /号码.*(?:无效|不在|未[^。]*注册|没有注册|尚未注册|不存在)|phone number.*(?:invalid|not registered)|isn.t on WhatsApp|not on WhatsApp/i.test(node.innerText || ''));
  const dialogPhone = invalidDialog?.innerText.match(/\+\s*\d[\d\s().-]{5,}\d/)?.[0].replace(/\D/g, '');
  const invalid = !!invalidDialog && (!dialogPhone || dialogPhone === phone ||
    (/^521[1-9]\d{9}$/.test(dialogPhone) ? '52' + dialogPhone.slice(3) === phone : /^521[1-9]\d{9}$/.test(phone) && '52' + phone.slice(3) === dialogPhone));
  if (invalid && dismissInvalid) {
    const button = [...invalidDialog.querySelectorAll('button, [role="button"]')].find(node =>
      node.getClientRects().length && /^(确定|好|关闭|OK|Close)$/i.test((node.getAttribute('aria-label') || node.innerText).trim()));
    button?.click();
  }
  const login = !composer && !!document.querySelector('div[data-ref], canvas[aria-label]') && /log in|scan|扫描|登录/i.test(document.body.innerText);
  const header = root?.querySelector('header');
  const labels = [...(header?.querySelectorAll('[title]') || [])].map(n => n.getAttribute('title'));
  if (header) labels.push(header.innerText.split('\n')[0]);
  const identities = [...(root?.querySelectorAll('[data-id]') || [])].map(n => n.getAttribute('data-id')?.match(/^(?:true|false)_(\d+)@(?:c\.us|s\.whatsapp\.net)_/)?.[1]).filter(Boolean);
  const title = header?.querySelector('[data-testid="conversation-info-header-chat-title"]')?.textContent?.trim() || header?.innerText.split('\n')[0]?.trim() || '';
  const headerId = header?.querySelector('[data-testid="conversation-info-header-button"]')?.id || '';
  const verified = labels.some(value => String(value).replace(/\D/g, '') === phone) || identities.includes(phone) || !!(binding && binding.phone === phone && binding.title === title && binding.headerId === headerId && title);
  const normalized = value => String(value).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim();
  const allMessages = [...(root?.querySelectorAll('[data-id]') || [])];
  const statusTitles = node => [...node.querySelectorAll('[data-testid="msg-meta"] svg title')].map(title => title.textContent);
  const statusLabels = node => [node, ...node.querySelectorAll('[data-testid="msg-meta"], [data-testid="msg-meta"] [aria-label], [data-testid="msg-meta"] [data-icon]')].map(item => item.getAttribute?.('aria-label') || item.getAttribute?.('data-icon') || '').filter(Boolean);
  const outgoing = allMessages.filter(node => node.getAttribute('data-id').startsWith('true_') || node.querySelector('[data-testid="tail-out"], .message-out, [aria-label="你："], [aria-label="You:"]') || statusTitles(node).some(title => ['wds-ic-sent','wds-ic-delivered','wds-ic-read','ic-sent','ic-delivered','ic-read','ic-clock'].includes(title)) || statusLabels(node).some(label => /sent|delivered|read|已发送|已送达|已读|clock|等待/i.test(label)));
  const freshOutgoing = outgoing.filter(node => !before.includes(node.getAttribute('data-id')));
  const textSelector = '.selectable-text, [data-testid="selectable-text"]';
  const candidates = freshOutgoing.filter(node => {
    if (attachment) return attachment.kind === 'image'
      ? !!node.querySelector('img, [data-testid*="media"], [data-testid*="image"], [data-testid="image-thumb"]')
      : node.innerText.includes(attachment.name);
    const segments = [...node.querySelectorAll(textSelector)].filter(segment =>
      !segment.parentElement.closest(textSelector) && !segment.closest('[data-testid="quoted-message"], [data-testid="link-preview"]'));
    const displayed = normalized(segments.map(segment => segment.innerText).join(' '));
    if (!segments.length) return false;
    if (displayed === normalized(body)) return true;
    // innerText omits the markers of WhatsApp's rendered ordered lists.
    const numbers = segments.flatMap(segment => [...segment.querySelectorAll('ol')].flatMap(list => {
      let number = list.start;
      return [...list.children].filter(item => item.tagName === 'LI').map(item => {
        if (item.hasAttribute('value')) number = item.value;
        const marker = number;
        number += list.reversed ? -1 : 1;
        return marker;
      });
    }));
    const markers = [...body.matchAll(/^ *(\d+)\. +/gm)];
    if (!numbers.length || numbers.length !== markers.length ||
        numbers.some((number, index) => number !== Number(markers[index][1]))) return false;
    return displayed === normalized(body.replace(/^ *\d+\. +/gm, ''));
  });
  const message = candidates.length === 1 ? candidates[0] : null;
  const acknowledged = message && (message.querySelector('[data-icon="msg-check"], [data-icon="msg-dblcheck"], [data-icon="msg-dblcheck-ack"]') || statusTitles(message).some(title => ['wds-ic-sent','wds-ic-delivered','wds-ic-read','ic-sent','ic-delivered','ic-read'].includes(title)) || statusLabels(message).some(label => /sent|delivered|read|已发送|已送达|已读/i.test(label)));
  const failed = message?.querySelector('[data-icon="msg-error"], [data-testid="msg-error"]');
  const sendButton = root?.querySelector('footer [data-icon="send"]')?.closest('button, [role="button"]') || [...(root?.querySelectorAll('footer button, footer [role="button"]') || [])].find(button => /^(send|发送)$/i.test(button.getAttribute('aria-label') || '') || [...button.querySelectorAll('svg title')].some(title=>/^(?:wds-)?ic-send(?:-filled)?$/.test(title.textContent)));
  return {
    online: navigator.onLine, invalid, login, verified, composer: !!composer, title, headerId,
    hasContactInfo: !!header?.querySelector('[data-testid="conversation-info-header-button"]'),
    draft: composer?.innerText || '', canSend: !!sendButton && !sendButton.disabled,
    ids: allMessages.map(n => n.getAttribute('data-id')),
    messageId: acknowledged ? message.getAttribute('data-id') : '', failed: !!failed,
    candidateCount: candidates.length,
    freshOutgoingCount: freshOutgoing.length,
  };
}

async function evaluate(contents, fn, ...args) {
  if (contents.isDestroyed()) throw new Error('账号浏览器已关闭');
  if (!contents.debugger.isAttached()) contents.debugger.attach('1.3');
  const expression = `(${fn.toString()})(${args.map(arg => JSON.stringify(arg)).join(',')})`;
  const result = await bounded(contents.debugger.sendCommand('Runtime.evaluate', {
    expression, returnByValue: true, awaitPromise: true,
  }), 10000, 'WhatsApp 页面未响应，读取会话状态超时。');
  if (result.exceptionDetails) throw new Error('WhatsApp 页面暂不可操作，请检查登录状态');
  return result.result.value;
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function bounded(promise, ms, reason = 'WhatsApp 页面加载超时，请检查网络后重试') {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(reason)), ms); })]); }
  finally { clearTimeout(timer); }
}

async function verifyNamedRecipient(contents, phone, timeout = 15000, trace = () => {}) {
  const opened = await evaluate(contents, () => {
    const button = [...document.querySelectorAll('button')].find(node => /^(新聊天|New chat)$/i.test(node.getAttribute('aria-label') || ''));
    if (!button) return false;
    button.click(); return true;
  });
  if (!opened) throw new Error('无法找到 WhatsApp 新聊天入口，不能核验已保存名称的号码。');
  trace('directory_opened');
  await wait(700);
  let inputReady = false;
  let start = Date.now();
  while (Date.now() - start < timeout) {
    if ((await evaluate(contents, inspectChat, phone)).invalid) throw new InvalidRecipientError();
    inputReady = await evaluate(contents, () => {
      const drawer = [...document.querySelectorAll('[data-testid="new-chat-drawer"], [data-testid="drawer-left"]')].find(n=>n.querySelector('input[role="textbox"], [contenteditable="true"]'));
      const input = drawer?.querySelector('input[role="textbox"], [contenteditable="true"]');
      if (!input) {
        const button = [...document.querySelectorAll('button')].find(node => /^(新聊天|New chat)$/i.test(node.getAttribute('aria-label') || ''));
        button?.click();
        return false;
      }
      input.focus();
      if (input.tagName === 'INPUT') input.select();
      else { const range = document.createRange(); range.selectNodeContents(input); const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range); }
      return true;
    });
    if (inputReady) break;
    await wait(150);
  }
  if (!inputReady) throw new Error('号码搜索输入框未就绪。');
  await contents.insertText(phone);
  trace('directory_query_entered');
  start = Date.now();
  let match = '';
  let stableSince = 0;
  while (Date.now() - start < timeout) {
    if ((await evaluate(contents, inspectChat, phone)).invalid) throw new InvalidRecipientError();
    const observation = await evaluate(contents, expected => {
      const drawer = [...document.querySelectorAll('[data-testid="new-chat-drawer"], [data-testid="drawer-left"]')].find(n=>n.querySelector('input[role="textbox"], [contenteditable="true"]'));
      const input = drawer?.querySelector('input[role="textbox"], [contenteditable="true"]');
      const query = (input?.value ?? input?.innerText ?? '').trim();
      const rows = [...(drawer?.querySelectorAll('[data-testid="cell-frame-container"]') || [])].filter(node => node.getBoundingClientRect().width > 0);
      const queryState = !input ? 'missing' : query === expected ? 'exact' :
        /^[+\d\s().-]+$/.test(query) && query.replace(/\D/g, '') === expected ? 'formatted_match' : 'mismatch';
      const name = rows.length === 1 ? rows[0].querySelector('[data-testid="cell-frame-title"]')?.innerText.trim() || '' : '';
      return {queryState, visibleResults: rows.length, hasResultTitle: Boolean(name), name};
    }, phone);
    const {name, ...detail} = observation;
    trace('directory_results', detail);
    const found = ['exact', 'formatted_match'].includes(detail.queryState) ? name : '';
    if (found && found === match && Date.now() - stableSince > 600) break;
    if (found !== match) { match = found; stableSince = Date.now(); }
    await wait(200);
  }
  if (!match || Date.now() - start >= timeout) throw new Error('此号码未返回唯一的联系人结果，消息未发送。');
  const selected = await evaluate(contents, (expected, name) => {
    const drawer = [...document.querySelectorAll('[data-testid="new-chat-drawer"], [data-testid="drawer-left"]')].find(n=>n.querySelector('input[role="textbox"], [contenteditable="true"]'));
    const input = drawer?.querySelector('input[role="textbox"], [contenteditable="true"]');
    const rows = [...(drawer?.querySelectorAll('[data-testid="cell-frame-container"]') || [])].filter(node => node.getBoundingClientRect().width > 0);
    const query = (input?.value ?? input?.innerText ?? '').trim();
    if (!/^[+\d\s().-]+$/.test(query) || query.replace(/\D/g, '') !== expected || rows.length !== 1 ||
      rows[0].querySelector('[data-testid="cell-frame-title"]')?.innerText.trim() !== name) return false;
    const rect = rows[0].getBoundingClientRect();
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    return rows[0].contains(document.elementFromPoint(x, y)) ? {x, y} : false;
  }, phone, match);
  if (!selected) throw new Error('号码搜索结果发生变化，已停止发送。');
  trace('directory_result_clickable');
  await contents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',x:selected.x,y:selected.y,button:'left',clickCount:1});
  await contents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',x:selected.x,y:selected.y,button:'left',clickCount:1});
  start = Date.now();
  while (Date.now() - start < timeout) {
    const state = await evaluate(contents, inspectChat, phone);
    trace('directory_chat_state', {composer: state.composer, hasTitle: Boolean(state.title), titleMatches: state.title === match, verified: state.verified});
    if(state.composer && state.title && state.title!==match && !await evaluate(contents,()=>[...document.querySelectorAll('[data-testid="new-chat-drawer"]')].some(n=>n.getBoundingClientRect().width&&n.innerText.trim()))){
      await nativeClick(contents,'[data-testid="conversation-info-header-button"]');
      const deadline=Date.now()+timeout;
      while(Date.now()<deadline){
        const correct = await evaluate(contents, findVerifiedContactPanel, phoneAliases(phone));
        if(correct){
          await evaluate(contents,()=>document.querySelector('[data-testid="drawer-right"] button[aria-label="关闭"], [data-testid="drawer-right"] button[aria-label="Close"]')?.click());
          return {phone,title:state.title,headerId:state.headerId};
        }
        await wait(200);
      }
      throw new Error('用户名搜索结果对应的电话号码无法核实，消息未发送。');
    }
    if (state.composer && state.title.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'').trim() === match.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'').trim() && !await evaluate(contents, () => [...document.querySelectorAll('[data-testid="drawer-left"]')].some(n => n.getBoundingClientRect().width && /新聊天|New chat/.test(n.innerText.slice(0,30))))) {
      return { phone, title: state.title, headerId: state.headerId };
    }
    await wait(200);
  }
  throw new Error('号码对应的会话尚未就绪，消息未发送。');
}

async function prepareRecipient(contents, phone, {mockUrl, readyTimeout = 45000, trace = () => {}} = {}) {
  trace('current_chat_check');
  const initial = await evaluate(contents, inspectChat, phone);
  if (initial.invalid) throw new InvalidRecipientError();
  if (initial.draft.trim()) throw new Error('所选账号有未发送草稿，请先处理草稿再继续任务。');
  if (initial.composer && initial.verified) return null;
  if (!mockUrl) return verifyNamedRecipient(contents, phone, Math.min(readyTimeout, 15000), trace);
  await bounded(contents.loadURL(`${mockUrl}?phone=${phone}`), readyTimeout);
  const start = Date.now();
  while (Date.now() - start < readyTimeout) {
    const state = await evaluate(contents, inspectChat, phone);
    trace('mock_chat_state', {composer: state.composer, verified: state.verified, online: state.online, login: state.login, invalid: state.invalid});
    if (state.invalid) throw new InvalidRecipientError();
    if (!state.online || state.login) throw new Error(state.login ? '账号未登录，请先扫码登录。' : '账号网络已断开，请检查连接。');
    if (state.composer && state.verified) return null;
    await wait(300);
  }
  throw new Error('会话输入框未就绪，请检查账号登录或网络连接。');
}

async function nativeClick(contents, selector, timeout=10000) {
  const deadline=Date.now()+timeout;
  let previous=null;
  while(Date.now()<deadline){
    const point=await evaluate(contents,selector=>{
      const nodes=[...document.querySelectorAll(selector)].filter(n=>n.getBoundingClientRect().width>0&&n.getBoundingClientRect().height>0&&!n.closest('[inert],[aria-hidden="true"]')&&!n.disabled&&n.getAttribute('aria-disabled')!=='true');
      for(const node of nodes){
        node.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
        const r=node.getBoundingClientRect();const x=r.x+r.width/2,y=r.y+r.height/2;
        const hit=document.elementFromPoint(x,y);
        if(hit&&(hit===node||node.contains(hit)))return {x,y};
      }
      return null;
    },selector);
    if(point&&previous&&Math.abs(point.x-previous.x)<1&&Math.abs(point.y-previous.y)<1){
      for(const type of ['mousePressed','mouseReleased'])await contents.debugger.sendCommand('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});
      return;
    }
    previous=point;await wait(150);
  }
  throw new Error(`联系人控件不可点击（${selector}），尚未发送。`);
}

function phoneAliases(phone) {
  // WhatsApp may display the legacy +52 1 prefix for Mexican mobile numbers.
  const aliases = [phone];
  if (/^52[1-9]\d{9}$/.test(phone)) aliases.push('521' + phone.slice(2));
  else if (/^521[1-9]\d{9}$/.test(phone)) aliases.push('52' + phone.slice(3));
  // Argentine mobile numbers may be listed without the international mobile prefix 9.
  if (/^54[1-3]\d{9}$/.test(phone)) aliases.push('549' + phone.slice(2));
  else if (/^549[1-3]\d{9}$/.test(phone)) aliases.push('54' + phone.slice(3));
  // Brazilian WhatsApp contacts may display either mobile format.
  if (/^55[1-9]\d9[6-9]\d{7}$/.test(phone)) aliases.push(phone.slice(0, 4) + phone.slice(5));
  else if (/^55[1-9]\d[6-9]\d{7}$/.test(phone)) aliases.push(phone.slice(0, 4) + '9' + phone.slice(4));
  return aliases;
}

function findVerifiedContactPanel(aliases, requiresAction = false, verifiedUsername = '') {
  const panels = [...document.querySelectorAll('[data-testid="drawer-right"]')];
  for (const panel of panels) {
    const visible = node => node.getBoundingClientRect().width > 0 && node.getBoundingClientRect().height > 0;
    if (!visible(panel)) continue;
    const lines = panel.innerText.split('\n');
    const numberMatches = lines.some(line =>
      /^[+\d\s().\-\u200e\u200f\u2066-\u2069]+$/.test(line.trim()) &&
      aliases.includes(line.replace(/\D/g, '')));
    const usernameMatches = verifiedUsername && lines.some(line => line.trim().toLowerCase() === verifiedUsername);
    if (!numberMatches && !usernameMatches) continue;
    if (!requiresAction) return numberMatches;
    const buttons = [...panel.querySelectorAll('button,[role="button"]')].filter(visible);
    const edit = buttons.find(node => /^(编辑|Edit)$/i.test(node.getAttribute('aria-label') || ''));
    const add = buttons.find(node => /^(添加|添加到联系人|添加联系人|添加为联系人|保存联系人|Add|Add as contact|Add to contacts|Save contact)$/i.test((node.getAttribute('aria-label') || node.innerText).trim()));
    const action = numberMatches ? edit || add : add;
    if (!action) continue;
    document.querySelectorAll('[data-artway-contact-action]').forEach(node => node.removeAttribute('data-artway-contact-action'));
    action.setAttribute('data-artway-contact-action', 'true');
    return {edit: action === edit, username: numberMatches ? '' : verifiedUsername};
  }
  return false;
}

async function syncContactName(contents, phone, desiredName, binding, timeout=45000) {
  const current = await evaluate(contents, inspectChat, phone, '', [], null, binding);
  if (!current.verified || !current.composer) throw new Error('联系人名称同步前，收件人核验失败。');
  if (current.title === desiredName) return binding;
  const verifiedUsername = /^@[a-z0-9_.]+$/i.test(current.title) ? current.title.toLowerCase() : '';
  await nativeClick(contents,'[data-testid="conversation-info-header-button"]');
  const aliases = phoneAliases(phone);
  const start=Date.now();
  let action;
  let lastOpen = Date.now();
  while(Date.now()-start<timeout){
    if (Date.now() - lastOpen > 1500) {
      await evaluate(contents,()=>{
        const panels=[...document.querySelectorAll('[data-testid="drawer-right"]')];
        if(!panels.some(n=>n.getBoundingClientRect().width>0&&n.innerText.trim()))document.querySelector('[data-testid="conversation-info-header-button"]')?.click();
      });
      lastOpen=Date.now();
    }
    action = await evaluate(contents, findVerifiedContactPanel, aliases, true, verifiedUsername);
    if(action)break;await wait(200);
  }
  if (!action) throw new Error('无法读取联系人号码或新增/编辑入口，本条未发送。');
  if(action.edit){
    const state=await evaluate(contents,inspectChat,phone,'',[],null,binding);
    if(state.title===desiredName){await evaluate(contents,()=>document.querySelector('[data-testid="drawer-right"] button[aria-label="关闭"], [data-testid="drawer-right"] button[aria-label="Close"]')?.click());return binding||{phone,title:state.title,headerId:state.headerId};}
  }
  await nativeClick(contents,'[data-artway-contact-action="true"]');
  while(Date.now()-start<timeout){
    if(await evaluate(contents,()=>!!document.querySelector('[data-testid="contact-first-name-input"]')))break;
    await wait(200);
  }
  const usernameMatches = username => {
    const form = document.querySelector('[data-testid="save-contact-drawer"]');
    const input = form?.querySelector('[data-testid="text-input"][aria-label="用户名"], [data-testid="text-input"][aria-label="Username"]');
    const value = (input?.value || input?.innerText || '').trim().toLowerCase().replace(/^@/, '');
    return !!value && '@' + value === username;
  };
  if (action.username && !await evaluate(contents, usernameMatches, action.username)) {
    throw new Error('添加联系人表单的用户名与已核验会话不一致，未保存联系人。');
  }
  for(const [selector,value] of [['[data-testid="contact-first-name-input"]',desiredName],['[data-testid="contact-last-name-input"]','']]){
    let matched=false;
    for(let attempt=0;attempt<3&&!matched;attempt++){
      await nativeClick(contents,selector);
      // Lexical restores its own selection after focus. Use Chromium's editing
      // command rather than a DOM Range followed immediately by Backspace.
      await wait(150);
      await contents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'a',code:'KeyA',windowsVirtualKeyCode:65,modifiers:2,commands:['selectAll']});
      await contents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:'a',code:'KeyA',windowsVirtualKeyCode:65,modifiers:2});
      await contents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8});
      await contents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8});
      await wait(100);
      if(value)await contents.insertText(value);
      await wait(200);
      matched=await evaluate(contents,(selector,value)=>{
        const node=document.querySelector(selector);
        const normalize=text=>String(text||'').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'').replace(/\s+/g,' ').trim();
        return !!node&&normalize(node.innerText)===normalize(value);
      },selector,value);
    }
    if(!matched)throw new Error('联系人姓名输入未生效，已停止发送；请检查联系人编辑页。');
  }
  let save=false;
  const saveDeadline=Date.now()+10000;
  while(!save&&Date.now()<saveDeadline){
    save=await evaluate(contents,()=>{
      document.querySelectorAll('[data-artway-contact-save]').forEach(n=>n.removeAttribute('data-artway-contact-save'));
      const nodes=[...document.querySelectorAll('[data-testid="save-contact-drawer"] [data-testid="save-contact-btn"], [data-testid="drawer-right"] [data-testid="save-contact-btn"], [data-testid="save-contact-drawer"] button, [data-testid="save-contact-drawer"] [role="button"], [data-testid="drawer-right"] button, [data-testid="drawer-right"] [role="button"]')];
      const node=nodes.find(n=>n.getBoundingClientRect().width>0&&n.getBoundingClientRect().height>0&&!n.disabled&&n.getAttribute('aria-disabled')!=='true'&&(n.getAttribute('data-testid')==='save-contact-btn'||/^(保存|保存联系人|Save|Save contact)$/i.test((n.getAttribute('aria-label')||n.innerText).trim())));
      if(!node)return false;node.setAttribute('data-artway-contact-save','true');return true;
    });
    if(!save)await wait(200);
  }
  if(!save){
    // Saving is unnecessary if both stored fields already match the target.
    const same=await evaluate(contents,desired=>{
      const first=document.querySelector('[data-testid="contact-first-name-input"]');
      const last=document.querySelector('[data-testid="contact-last-name-input"]');
      return first?.innerText.trim()===desired&&!last?.innerText.trim()&&document.querySelector('#main header [data-testid="conversation-info-header-chat-title"]')?.innerText.trim()===desired;
    },desiredName);
    if(same){for(const type of ['keyDown','keyUp'])await contents.debugger.sendCommand('Input.dispatchKeyEvent',{type,key:'Escape',code:'Escape',windowsVirtualKeyCode:27});return {phone,title:desiredName,headerId:(await evaluate(contents,inspectChat,phone)).headerId};}
    throw new Error('联系人保存按钮未就绪，未发送。');
  }
  if (action.username && !await evaluate(contents, usernameMatches, action.username)) {
    throw new Error('保存前联系人用户名已变化，未保存联系人。');
  }
  await nativeClick(contents,'[data-artway-contact-save="true"]');
  const savedAt=Date.now();
  while(Date.now()-savedAt<timeout){
    const state=await evaluate(contents,inspectChat,phone,'',[],null,binding);
    if(state.title===desiredName&&!await evaluate(contents,()=>[...document.querySelectorAll('[data-testid="contact-first-name-input"]')].some(n=>n.getBoundingClientRect().width>0&&n.getBoundingClientRect().height>0))){
      await evaluate(contents,()=>document.querySelector('[data-testid="drawer-right"] button[aria-label="关闭"], [data-testid="drawer-right"] button[aria-label="Close"]')?.click());
      return {phone,title:state.title,headerId:state.headerId};
    }
    await wait(250);
  }
  throw new Error('联系人名称保存后未得到确认，消息未发送。');
}

async function sendWhatsAppMessage(contents, row, onDispatch, { mockUrl, readyTimeout = 45000, ackTimeout = 45000, saveProgress = () => {} } = {}) {
  let dispatched = Boolean(row.dispatched);
  let binding;
  let preparedText;
  const normalize = value => value.replace(/\s+/g, ' ').trim();
  const diagnostics = row.diagnostics ??= [];
  const trace = (stage, detail = {}) => {
    const previous = diagnostics.at(-1);
    if (previous?.stage === stage && JSON.stringify(previous.detail) === JSON.stringify(detail)) return;
    diagnostics.push({at: new Date().toISOString(), stage, detail});
    if (diagnostics.length > 80) diagnostics.shift();
    saveProgress();
  };
  try {
    trace('attempt_started');
    binding = await prepareRecipient(contents, row.phone, {mockUrl,readyTimeout,trace});
    trace('recipient_verified');
    if (row.contactName && !mockUrl) {
      trace('contact_name_sync');
      binding = await syncContactName(contents, row.phone, row.contactName, binding);
      trace('contact_name_synced');
    }
    let state = await evaluate(contents, inspectChat, row.phone, '', [], null, binding);
    if (state.draft.trim()) {
      trace('existing_draft');
      return { status: 'failed', fatal: true, reason: '此客户会话已有未发送草稿，请先处理。' };
    }
    const parts = row.attachments?.length
      ? [...(row.message ? [{body: row.message}] : []), ...row.attachments.map(attachment => ({ attachment }))]
      : (row.message ? [{body:row.message}] : []);
    const progress = row.partProgress ??= {};
    const describeProgress = () => {
      const confirmed = Object.values(progress).filter(part => part.status === 'confirmed').length;
      return confirmed ? `已确认发送 ${confirmed}/${parts.length} 项。` : '';
    };
    for (const [index, part] of parts.entries()) {
      if (progress[index]?.status === 'confirmed') continue;
      if (progress[index]?.status === 'awaiting') {
        return { status: 'unconfirmed', fatal: true, reason: describeProgress() + '有内容已提交但结果未确认，请先核实。' };
      }
      for (let attempt = 0; attempt < 2; attempt++) {
        const detail = {part: index + 1, kind: part.attachment?.kind || 'text', attempt: attempt + 1};
        try {
          trace('part_preparing', detail);
          state=await evaluate(contents,inspectChat,row.phone,'',[],null,binding);
          if(!state.verified)throw new Error('收件人核验失败。');
          const before=state.ids;
          if(part.attachment) {
            await uploadAttachment(contents, part.attachment, !!mockUrl, stage => trace(stage, detail));
          } else {
            await evaluate(contents, () => { document.querySelector('#main footer [contenteditable="true"][role="textbox"]').focus(); });
            if (!state.draft.trim()) {
              preparedText = part.body;
              await contents.insertText(part.body);
            }
            state=await evaluate(contents,inspectChat,row.phone,'',[],null,binding);
            if (!state.verified || normalize(state.draft) !== normalize(part.body)) throw new Error('发送前文字校验失败。');
          }
          const deadlineToSend = Date.now() + Math.min(5000, readyTimeout);
          let clicked;
          do {
            clicked = await evaluate(contents, findSendButton, !!part.attachment);
            if (clicked) break;
            await wait(150);
          } while (Date.now() < deadlineToSend);
          if(!clicked)throw new Error('未找到可用发送按钮。');
          state = await evaluate(contents, inspectChat, row.phone, '', [], null, binding);
          if (!state.verified || (!part.attachment && normalize(state.draft) !== normalize(part.body))) {
            throw new Error('发送前会话或草稿已变化。');
          }
          clicked = await evaluate(contents, findSendButton, !!part.attachment);
          if (!clicked) throw new Error('发送按钮已移位或被遮挡，本项未提交。');
          trace('part_send_button_verified', detail);
          onDispatch();
          preparedText = undefined;
          dispatched = true;
          progress[index] = { status: 'awaiting' };
          saveProgress();
          await contents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',x:clicked.x,y:clicked.y,button:'left',clickCount:1});
          await contents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',x:clicked.x,y:clicked.y,button:'left',clickCount:1});
          trace('part_click_dispatched', detail);
          const deadline = Date.now() + ackTimeout;
          while (Date.now() < deadline) {
            state = await evaluate(contents, inspectChat, row.phone, part.body || '', before,
              part.attachment ? {kind: part.attachment.kind, name: part.attachment.name} : null, binding);
            trace('part_receipt_observed', {...detail, outgoing: state.freshOutgoingCount, candidates: state.candidateCount, confirmed: !!state.messageId, failed: state.failed, verified: state.verified, online: state.online, login: state.login});
            if (!state.verified || !state.online || state.login) throw new Error('会话或连接发生变化，发送结果待核实。');
            if (state.messageId) {
              progress[index] = { status: 'confirmed', messageId: state.messageId };
              saveProgress();
              break;
            }
            if (state.failed) {
              progress[index] = { status: 'failed' };
              saveProgress();
              if (attempt === 1) return {
                status: describeProgress() ? 'unconfirmed' : 'failed',
                reason: describeProgress() + 'WhatsApp 显示此项发送失败，已重试一次。',
              };
              throw new Error('WhatsApp 明确显示此项发送失败。');
            }
            await wait(300);
          }
          if (progress[index]?.status !== 'confirmed') {
            const detail = state.candidateCount === 0 ? '未检测到新发出的消息' :
              state.candidateCount === 1 ? '检测到新消息，但未收到发送回执' : '检测到多条候选消息，无法对应本次发送';
            throw new Error(`WhatsApp 发送结果待核实：${detail}。`);
          }
          break;
        } catch (error) {
          trace('part_error', {...detail, reason: error.message});
          if (progress[index]?.status === 'awaiting') {
            return {status: 'unconfirmed', fatal: !state.online || state.login, reason: describeProgress() + error.message};
          }
          if (attempt === 1 || progress[index]?.status === 'confirmed' || error.code === 'CAMPAIGN_STOPPED_BEFORE_DISPATCH') {
            error.message = describeProgress() + error.message;
            throw error;
          }
          // A prepared attachment may leave a preview open. Close it before retrying.
          if (part.attachment) {
            for (const type of ['keyDown', 'keyUp']) {
              await contents.debugger.sendCommand('Input.dispatchKeyEvent', {type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
            }
          }
          await wait(350);
        }
      }
    }
    return {status: 'succeeded', messageId: parts.map((_, index) => progress[index].messageId).join(',')};
  } catch (error) {
    trace('attempt_error', {reason: error.message});
    if (preparedText) {
      try {
        const chat = await evaluate(contents, inspectChat, row.phone, '', [], null, binding);
        if (chat.verified && normalize(chat.draft) === normalize(preparedText)) {
          await evaluate(contents, () => document.querySelector('#main footer [contenteditable="true"][role="textbox"]').focus());
          await contents.debugger.sendCommand('Input.dispatchKeyEvent', {
            type: 'keyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2, commands: ['selectAll'],
          });
          await contents.debugger.sendCommand('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8});
          await contents.debugger.sendCommand('Input.dispatchKeyEvent', {type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8});
        }
      } catch {}
    }
    if (!dispatched && error instanceof InvalidRecipientError) {
      // Dismiss an explicit number error before the next recipient is opened.
      try {
        trace('recipient_unregistered');
        await evaluate(contents, inspectChat, row.phone, '', [], null, null, true);
        const deadline = Date.now() + 2000;
        while (Date.now() < deadline) {
          if (!(await evaluate(contents, inspectChat, row.phone)).invalid) {
            trace('invalid_dialog_closed');
            return { status: 'skipped', reason: error.message };
          }
          await wait(100);
        }
      } catch {}
      trace('invalid_dialog_blocking');
      return { status: 'skipped', fatal: true, reason: '号码无效，已跳过。WhatsApp 提示窗口仍未关闭，请关闭后继续。' };
    }
    try { await contents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27}); await contents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27}); } catch {}
    return { status: dispatched ? 'unconfirmed' : 'failed', fatal: true, reason: error.message, code: error.code, retryable: !dispatched && !Object.keys(row.partProgress || {}).length && /联系人.*(?:入口|未就绪|未得到确认)|唯一的联系人|会话输入框未就绪/.test(error.message) };
  }
}
function findSendButton(media, remember = false) {
  const scope = media ? document : document.querySelector('#main footer');
  if (!scope) return null;
  const buttons = new Set([...scope.querySelectorAll('[data-icon="send"], svg title, [aria-label]')]
    .filter(node => node.getAttribute('data-icon') === 'send' ||
      /^(?:wds-)?ic-send(?:-filled)?$/.test(node.tagName === 'title' ? node.textContent : '') ||
      /^(Send|发送)$/i.test(node.getAttribute('aria-label') || ''))
    .map(node => node.closest('button, [role="button"]'))
    .filter(button => button && (!media || !button.closest('#main footer'))));
  if (remember) {
    globalThis.artwayExistingMediaSendButtons = new WeakSet(
      [...buttons].filter(button => button.getBoundingClientRect().width > 0 && button.getBoundingClientRect().height > 0));
    return null;
  }
  const points = [];
  for (const button of buttons) {
    if (media && globalThis.artwayExistingMediaSendButtons?.has(button)) continue;
    if (button.disabled || button.getAttribute('aria-disabled') === 'true' || button.closest('[inert], [aria-hidden="true"]')) continue;
    const rect = button.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    if (button.contains(document.elementFromPoint(x, y))) points.push({x, y});
  }
  return points.length === 1 ? points[0] : null;
}

async function uploadAttachment(contents, attachment, testPage = false, trace = () => {}) {
  // Intercept before the menu click: setting files via DOM does not close a
  // native Windows picker that WhatsApp has already opened.
  let chooser = null;
  const onChooser = (_event, method, params) => { if (method === 'Page.fileChooserOpened') chooser = params; };
  contents.debugger.on('message', onChooser);
  try {
    await contents.debugger.sendCommand('Page.enable');
    await contents.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true });
    return await uploadAttachmentFile(contents, attachment, testPage, () => chooser, trace);
  } finally {
    contents.debugger.removeListener('message', onChooser);
    if (!contents.isDestroyed() && contents.debugger.isAttached()) {
      await contents.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled: false });
    }
  }
}

async function uploadAttachmentFile(contents, attachment, testPage = false, getChooser = () => null, trace = () => {}) {
  const fs=require('node:fs');
  if(!fs.existsSync(attachment.path))throw new Error(`附件“${attachment.name}”已丢失。`);
  trace('attachment_file_found');
  await evaluate(contents, findSendButton, true, true);
  if(!testPage) await evaluate(contents,()=>{
    const button=document.querySelector('#main footer button[aria-label="附加"],#main footer button[aria-label="Attach"],#main footer [data-icon="plus-rounded"],#main footer [data-icon="clip"]')?.closest('button,[role="button"]');
    if (!button) throw new Error('WhatsApp 附加按钮未就绪。');
    button.click();
  });
  if(!testPage) await wait(350);
  const menuClicked=testPage || await (async()=>{
    const deadline=Date.now()+5000;
    while(Date.now()<deadline){
      const point=await evaluate(contents,kind=>{
        const terms=kind==='image'?/照片和视频|照片与视频|Photos\s*(?:and|&)\s*Videos|Photos/i:/文档|文件|Document/i;
        const nodes=[...document.querySelectorAll('[role="menu"] [role="menuitem"], [role="menu"] button, [role="menu"] [role="button"], [data-testid*="attach"] button, [data-testid*="attach"] [role="button"]')].filter(n=>n.getBoundingClientRect().width>0&&n.getBoundingClientRect().height>0);
        const node=nodes.find(n=>terms.test((n.innerText||n.getAttribute('aria-label')||'').trim()));
        if (!node || node.disabled || node.getAttribute('aria-disabled') === 'true') return null;
        const rect = node.getBoundingClientRect();
        const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
        const hit = document.elementFromPoint(x, y);
        if (!hit || !node.contains(hit)) return null;
        document.querySelectorAll('[data-artway-photo-input]').forEach(input => input.removeAttribute('data-artway-photo-input'));
        globalThis.artwayExistingFileInputs = new WeakSet(document.querySelectorAll('input[type="file"]'));
        return {x,y};
      },attachment.kind);
      if(point){
        for(const type of ['mousePressed','mouseReleased'])await contents.debugger.sendCommand('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});
        return true;
      }
      await wait(200);
    }
    return false;
  })();
  if(!menuClicked)throw new Error(`未找到“${attachment.kind==='image'?'照片和视频':'文档'}”入口，图片未发送。`);
  trace('attachment_menu_selected');
  await wait(testPage?0:350);
  await contents.debugger.sendCommand('DOM.enable');
  if (!testPage) {
    const deadline = Date.now() + 5000;
    while (!getChooser() && Date.now() < deadline) await wait(100);
    const chooser = getChooser();
    if (!chooser?.backendNodeId) {
      const input = attachment.kind === 'image' && await evaluate(contents, () => {
        const existing = globalThis.artwayExistingFileInputs;
        if (!existing) return false;
        const inputs = [...document.querySelectorAll('input[type="file"][multiple]')].filter(node =>
          !existing.has(node) && /image\//i.test(node.accept) && /video\//i.test(node.accept));
        if (inputs.length !== 1) return false;
        inputs[0].setAttribute('data-artway-photo-input', 'true');
        return true;
      });
      if (!input) throw new Error('未找到本次操作对应的照片或文档入口，附件未发送。');
      const {root} = await contents.debugger.sendCommand('DOM.getDocument');
      const {nodeId} = await contents.debugger.sendCommand('DOM.querySelector', {nodeId: root.nodeId, selector: 'input[data-artway-photo-input="true"]'});
      if (!nodeId) throw new Error('照片入口已关闭，图片未发送。');
      await contents.debugger.sendCommand('DOM.setFileInputFiles', {nodeId, files: [attachment.path]});
      trace('attachment_file_input_fallback');
    } else {
      const {node} = await contents.debugger.sendCommand('DOM.describeNode', {backendNodeId: chooser.backendNodeId});
      const attrs = Object.fromEntries(Array.from({length: (node.attributes || []).length / 2}, (_,i) => [node.attributes[i*2], node.attributes[i*2+1]]));
      if (attachment.kind === 'image' && (!/video/.test(attrs.accept || '') || !Object.hasOwn(attrs,'multiple'))) throw new Error('本次文件入口不是照片和视频，已停止上传。');
      await contents.debugger.sendCommand('DOM.setFileInputFiles', {backendNodeId: chooser.backendNodeId, files: [attachment.path]});
    }
  } else {
    const documentNode=await contents.debugger.sendCommand('DOM.getDocument',{});
    const selector=attachment.kind==='image'?'input[type="file"][multiple]':'input[type="file"]:not([accept])';
    const {nodeId}=await contents.debugger.sendCommand('DOM.querySelector',{nodeId:documentNode.root.nodeId,selector});
    if(!nodeId)throw new Error('测试附件入口不可用。');
    await contents.debugger.sendCommand('DOM.setFileInputFiles',{nodeId,files:[attachment.path]});
  }
  trace('attachment_file_supplied');
  const start=Date.now();
  while(Date.now()-start<20000){
    const ready = await evaluate(contents, findSendButton, true);
    if (ready) {
      trace('attachment_preview_ready');
      return;
    }
    await wait(250);
  }
  throw new Error('附件预览未就绪，没有发送此附件。');
}

module.exports = { sendWhatsAppMessage, inspectChat, prepareRecipient, syncContactName, evaluate, uploadAttachment, findVerifiedContactPanel, phoneAliases };
