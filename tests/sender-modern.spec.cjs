const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {test,expect,_electron}=require('@playwright/test');
test('recognizes and dismisses the Chinese unregistered-number alert before dispatch', async () => {
  const root = path.resolve(__dirname, '..');
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'artway-unregistered-number-'));
  const app = await _electron.launch({
    executablePath: require('electron'), args: [root], cwd: root,
    env: {...process.env, ARTWAY_USER_DATA_DIR: data, ARTWAY_MOCK_BROWSER: '1', ARTWAY_SKIP_CDP: '1'},
  });
  try {
    const page = await app.firstWindow();
    await page.setContent(`
      <div role="alertdialog">
        <p>电话号码+673 881 9089没有注册 WhatsApp。</p>
        <button onclick="this.closest('[role=alertdialog]').remove()">确定</button>
      </div>
    `);
    const result = await app.evaluate(async ({app, BrowserWindow}) => {
      const sender = process.mainModule.require(app.getAppPath() + '/electron/lib/whatsapp-sender.cjs');
      const web = BrowserWindow.getAllWindows()[0].webContents;
      const unrelated = await sender.evaluate(web, sender.inspectChat, '6738819000', '', [], null, null, true);
      const row = {phone: '6738819089', message: 'Test'};
      const result = await sender.sendWhatsAppMessage(web, row, () => { throw new Error('Unexpected dispatch'); });
      return {wrongNumberMatched: unrelated.invalid, result, stages: row.diagnostics.map(entry => entry.stage)};
    });
    expect(result.wrongNumberMatched).toBe(false);
    expect(result.result).toEqual({status: 'skipped', reason: 'WhatsApp 确认号码无效或未注册，已跳过。'});
    expect(result.stages).toContain('invalid_dialog_closed');
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
  } finally { await app.close(); }
});

test('clears a campaign draft when paused before dispatch', async () => {
 const root = path.resolve(__dirname, '..');
 const data = fs.mkdtempSync(path.join(os.tmpdir(), 'artway-paused-draft-'));
 const app = await _electron.launch({
   executablePath: require('electron'), args: [root], cwd: root,
   env: {...process.env, ARTWAY_USER_DATA_DIR: data, ARTWAY_MOCK_BROWSER: '1', ARTWAY_SKIP_CDP: '1'},
 });
 try {
   const page = await app.firstWindow();
   await page.waitForLoadState('load');
   const result = await app.evaluate(async ({app, BrowserWindow}) => {
     const {pathToFileURL} = process.mainModule.require('node:url');
     const sender = process.mainModule.require(app.getAppPath() + '/electron/lib/whatsapp-sender.cjs');
     const contents = BrowserWindow.getAllWindows()[0].webContents;
     const row = {phone: '10000000001', message: 'Campaign draft'};
     const result = await sender.sendWhatsAppMessage(contents, row, () => {
       throw Object.assign(new Error('Paused'), {code: 'CAMPAIGN_STOPPED_BEFORE_DISPATCH'});
     }, {mockUrl: pathToFileURL(app.getAppPath() + '/electron/mock-send.html').href, readyTimeout: 2500});
     const chat = await sender.evaluate(contents, sender.inspectChat, row.phone);
     return {code: result.code, reason: result.reason, draft: chat.draft.trim(), sent: chat.ids.length};
   });
   expect(result).toEqual({code: 'CAMPAIGN_STOPPED_BEFORE_DISPATCH', reason: 'Paused', draft: '', sent: 0});
 } finally { await app.close(); }
});

test('recognizes current WhatsApp message ids and SVG receipts without counting incoming or old messages',async()=>{
 const root=path.resolve(__dirname,'..');const data=fs.mkdtempSync(path.join(os.tmpdir(),'artway-modern-'));
 const app=await _electron.launch({executablePath:require('electron'),args:[root],cwd:root,env:{...process.env,ARTWAY_USER_DATA_DIR:data,ARTWAY_MOCK_BROWSER:'1',ARTWAY_SKIP_CDP:'1'}});
 try{
 const page=await app.firstWindow();
 await page.setContent(`<div id="main"><header><button data-testid="conversation-info-header-button" id="header-1"></button><span data-testid="conversation-info-header-chat-title">Saved contact</span></header><footer><div contenteditable="true" role="textbox"></div></footer><div data-id="old"><span data-testid="tail-out"></span><span class="selectable-text">test</span><div data-testid="msg-meta"><svg><title>wds-ic-read</title></svg></div></div><div data-id="new"><span aria-label="你："></span><span class="selectable-text">test</span><div data-testid="msg-meta"><svg><title>wds-ic-sent</title></svg></div></div></div>`);
 const source=fs.readFileSync(path.join(root,'electron/lib/whatsapp-sender.cjs'),'utf8');
 const functionSource=source.slice(source.indexOf('function inspectChat'),source.indexOf('\nasync function evaluate'));
 const inspect=async(binding,before=['old'],body='test')=>page.evaluate(({source,binding,before,body})=>{const fn=new Function(`${source};return inspectChat;`)();return fn('10000000001',body,before,null,binding);},{source:functionSource,binding,before,body});
 const binding={phone:'10000000001',title:'Saved contact',headerId:'header-1'};
 expect((await inspect(binding)).messageId).toBe('new');expect((await inspect(binding)).verified).toBe(true);
 await page.locator('[data-id="new"] .selectable-text').evaluate(node => {
   node.textContent = 'te';
   const next = node.cloneNode();
   next.textContent = 'st';
   node.after(next);
 });
 expect((await inspect(binding)).messageId).toBe('');
 expect((await inspect(binding, ['old'], 'te\nst')).messageId).toBe('new');
 await page.locator('[data-id="new"] .selectable-text').last().evaluate(node => {
   node.previousElementSibling.textContent = 'test';
   node.remove();
 });
 await page.locator('[data-id="new"] .selectable-text').evaluate(node => {
   node.innerHTML = '<ol><li>First line</li><li>Second line</li></ol>';
 });
 expect((await inspect(binding, ['old'], '1. First line\n2. Second line')).messageId).toBe('new');
 expect((await inspect(binding, ['old'], '1. First line\n3. Second line')).messageId).toBe('');
 await page.locator('[data-id="new"] .selectable-text').evaluate(node => node.textContent = 'test');
 expect((await inspect(null)).verified).toBe(false);
 await page.locator('[data-id="new"] svg title').evaluate(n=>n.textContent='ic-clock');expect((await inspect(binding)).messageId).toBe('');
 await page.locator('[data-id="new"] svg title').evaluate(n=>n.textContent='wds-ic-delivered');expect((await inspect(binding)).messageId).toBe('new');
 await page.locator('[data-id="new"] svg title').evaluate(n=>n.textContent='');
 await page.locator('[data-id="new"] [data-testid="msg-meta"]').evaluate(n=>n.setAttribute('aria-label',' 已读 '));
 expect((await inspect(binding)).messageId).toBe('new');
 await page.locator('[data-testid="conversation-info-header-chat-title"]').evaluate(n=>n.textContent='Other contact');expect((await inspect(binding)).verified).toBe(false);
 }finally{await app.close();}
});

test('renames a contact when WhatsApp shows the legacy Mexican mobile prefix',async()=>{
 const root=path.resolve(__dirname,'..'),data=fs.mkdtempSync(path.join(os.tmpdir(),'artway-contact-sync-'));
 const app=await _electron.launch({executablePath:require('electron'),args:[root],cwd:root,env:{...process.env,ARTWAY_USER_DATA_DIR:data,ARTWAY_MOCK_BROWSER:'1',ARTWAY_SKIP_CDP:'1'}});
 try{
 const page=await app.firstWindow();await page.setContent(`<div id="main"><header><button data-testid="conversation-info-header-button" id="h">Info</button><span data-testid="conversation-info-header-chat-title">Old name</span></header><footer><div role="textbox" contenteditable="true"></div></footer></div><div data-testid="drawer-right" style="position:absolute;top:80px"><div>+52 1 55 0000 0000</div><button aria-label="编辑">Edit</button><div id="form" hidden><div data-testid="contact-first-name-input" contenteditable="true">Old name</div><div data-testid="contact-last-name-input" contenteditable="true">Surname</div><div role="button" data-testid="save-contact-btn">Save</div></div></div><script>document.querySelector('[aria-label="编辑"]').onclick=()=>document.querySelector('#form').hidden=false;document.querySelector('[data-testid="save-contact-btn"]').onclick=()=>{document.querySelector('[data-testid="conversation-info-header-chat-title"]').textContent=document.querySelector('[data-testid="contact-first-name-input"]').innerText.trim();document.querySelector('#form').remove();};</script>`);
 const result=await app.evaluate(async({app,BrowserWindow})=>{const sender=process.mainModule.require(app.getAppPath()+'/electron/lib/whatsapp-sender.cjs');return sender.syncContactName(BrowserWindow.getAllWindows()[0].webContents,'525500000000','Example 墨西哥',{phone:'525500000000',title:'Old name',headerId:'h'},3000);});
 expect(result.title).toBe('Example 墨西哥');
 }finally{await app.close();}
});

test('photo upload handles a missing chooser event without touching the sticker input', async () => {
  const root = path.resolve(__dirname, '..');
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'artway-photo-fallback-'));
  const photo = path.join(data, 'test.png');
  fs.writeFileSync(photo, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j4OcAAAAASUVORK5CYII=', 'base64'));
  const app = await _electron.launch({executablePath: require('electron'), args: [root], cwd: root, env: {...process.env, ARTWAY_USER_DATA_DIR: data, ARTWAY_MOCK_BROWSER: '1'}});
  try {
    const page = await app.firstWindow();
    await page.setContent(`
      <div id="main"><footer><button aria-label="附加">Attach</button></footer></div>
      <input id="sticker" type="file" accept="image/*" hidden>
      <div role="menu" hidden><button role="menuitem">照片和视频</button></div>
      <script>
        document.querySelector('footer button').onclick = () => document.querySelector('[role="menu"]').hidden = false;
        document.querySelector('[role="menuitem"]').onclick = () => {
          document.querySelector('[role="menu"]').hidden = true;
          const input = document.createElement('input');
          input.type = 'file'; input.multiple = true; input.accept = 'image/*,video/mp4'; input.hidden = true;
          input.onchange = () => {
            const button = document.createElement('button');
            button.setAttribute('aria-label', '发送');
            button.textContent = 'Photo preview';
            document.body.append(button);
          };
          document.body.append(input);
        };
      </script>`);
    await app.evaluate(async ({app, BrowserWindow}, file) => {
      const sender = process.mainModule.require(app.getAppPath() + '/electron/lib/whatsapp-sender.cjs');
      const contents = BrowserWindow.getAllWindows()[0].webContents;
      await sender.evaluate(contents, () => true);
      await sender.uploadAttachment(contents, {kind: 'image', name: 'test.png', path: file});
    }, photo);
    await expect(page.getByRole('button', {name: '发送'})).toBeVisible();
    expect(await page.locator('#sticker').evaluate(input => input.files.length)).toBe(0);
  } finally { await app.close(); }
});

test('waits for the new photo send button to become clickable', async () => {
  const root = path.resolve(__dirname, '..');
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'artway-photo-overlay-'));
  const photo = path.join(data, 'test.png');
  fs.writeFileSync(photo, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j4OcAAAAASUVORK5CYII=', 'base64'));
  const app = await _electron.launch({
    executablePath: require('electron'), args: [root], cwd: root,
    env: {...process.env, ARTWAY_USER_DATA_DIR: data, ARTWAY_MOCK_BROWSER: '1', ARTWAY_SKIP_CDP: '1'},
  });
  try {
    const page = await app.firstWindow();
    await page.setContent(`
      <main id="main"><header><span title="+10000000001">Contact</span></header>
      <section id="messages"></section><footer><div role="textbox" contenteditable="true"></div></footer></main>
      <button aria-label="Send" onclick="document.body.dataset.wrongClick = 'true'">Unrelated send</button>
      <input type="file" multiple hidden>
      <script>
        document.querySelector('input').onchange = () => {
          const preview = document.createElement('div');
          preview.setAttribute('role', 'dialog');
          preview.innerHTML = '<button aria-label="Send">Send photo</button>';
          const overlay = document.createElement('div');
          overlay.style.cssText = 'position:fixed;inset:0;z-index:10';
          document.body.append(preview, overlay);
          setTimeout(() => overlay.remove(), 700);
          preview.querySelector('button').onclick = () => {
            document.querySelector('#messages').innerHTML =
              '<div data-id="true_10000000001@c.us_photo"><img><span data-icon="msg-check"></span></div>';
            preview.remove();
          };
        };
      </script>
    `);
    const result = await app.evaluate(async ({app, BrowserWindow}, file) => {
      const sender = process.mainModule.require(app.getAppPath() + '/electron/lib/whatsapp-sender.cjs');
      const contents = BrowserWindow.getAllWindows()[0].webContents;
      return sender.sendWhatsAppMessage(contents, {
        phone: '10000000001', message: '', attachments: [{kind: 'image', name: 'test.png', path: file}],
      }, () => {}, {mockUrl: 'unused', ackTimeout: 1500});
    }, photo);
    expect(result).toEqual({status: 'succeeded', messageId: 'true_10000000001@c.us_photo'});
    expect(await page.locator('body').getAttribute('data-wrong-click')).toBeNull();
  } finally { await app.close(); }
});

for (const [country, phone, profileNumber] of [
  ['Argentine', '543515550100', '+54 9 351 555-0100'],
  ['Brazilian current-format', '5585995550100', '+55 85 9555-0100'],
  ['Brazilian legacy-format', '558595550100', '+55 85 99555-0100'],
]) {
test(`verifies a ${country} mobile number in contact info after a directory search`, async () => {
  const root = path.resolve(__dirname, '..');
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'artway-argentine-mobile-'));
  const app = await _electron.launch({
    executablePath: require('electron'), args: [root], cwd: root,
    env: {...process.env, ARTWAY_USER_DATA_DIR: data, ARTWAY_MOCK_BROWSER: '1', ARTWAY_SKIP_CDP: '1'},
  });
  try {
    const page = await app.firstWindow();
    await page.setContent(`
      <button aria-label="New chat" onclick="document.querySelector('#directory').hidden = false">New chat</button>
      <div id="directory" data-testid="new-chat-drawer" hidden>
        <input role="textbox">
        <div data-testid="cell-frame-container" onclick="this.parentElement.hidden = true; document.querySelector('#main').hidden = false">
          <span data-testid="cell-frame-title">Directory name</span>
        </div>
      </div>
      <div id="main" hidden><header><button data-testid="conversation-info-header-button"
        onclick="document.querySelector('#info').hidden = false">Business name</button></header>
        <footer><div role="textbox" contenteditable="true"></div></footer></div>
      <div id="info" data-testid="drawer-right" hidden>
        <div>${profileNumber}</div>
        <button aria-label="Close" onclick="this.parentElement.hidden = true">Close</button>
      </div>
    `);
    const result = await app.evaluate(async ({app, BrowserWindow}, phone) => {
      const sender = process.mainModule.require(app.getAppPath() + '/electron/lib/whatsapp-sender.cjs');
      const web = BrowserWindow.getAllWindows()[0].webContents;
      return sender.prepareRecipient({
        debugger: web.debugger,
        isDestroyed: () => web.isDestroyed(),
        insertText: value => web.insertText(value),
        loadURL: () => { throw new Error('Unexpected navigation outside the directory search'); },
      }, phone, {readyTimeout: 3000});
    }, phone);
    expect(result).toEqual({phone, title: 'Business name', headerId: ''});
    await expect(page.locator('#info')).toBeHidden();
  } finally { await app.close(); }
});
}

for (const searchValue of ['18764692701', '1(876)4692701', '+1 876-469-2701']) {
test(`accepts a WhatsApp search field displaying the example as ${searchValue}`, async () => {
  const root = path.resolve(__dirname, '..');
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'artway-formatted-number-'));
  const app = await _electron.launch({
    executablePath: require('electron'), args: [root], cwd: root,
    env: {...process.env, ARTWAY_USER_DATA_DIR: data, ARTWAY_MOCK_BROWSER: '1', ARTWAY_SKIP_CDP: '1'},
  });
  try {
    const page = await app.firstWindow();
    await page.setContent(`
      <button aria-label="New chat" onclick="document.querySelector('#directory').hidden = false">New chat</button>
      <div id="directory" data-testid="new-chat-drawer" hidden>
        New chat
        <input role="textbox" oninput="if (this.value === '18764692701') this.value = '${searchValue}'">
        <div data-testid="cell-frame-container" onclick="this.parentElement.hidden = true; document.querySelector('#main').hidden = false">
          <span data-testid="cell-frame-title">Saved name</span>
        </div>
      </div>
      <div id="main" hidden><header>Saved name</header><footer><div role="textbox" contenteditable="true"></div></footer></div>
    `);
    const result = await app.evaluate(async ({app, BrowserWindow}) => {
      const sender = process.mainModule.require(app.getAppPath() + '/electron/lib/whatsapp-sender.cjs');
      const web = BrowserWindow.getAllWindows()[0].webContents;
      return sender.prepareRecipient({
        debugger: web.debugger,
        isDestroyed: () => web.isDestroyed(),
        insertText: value => web.insertText(value),
        loadURL: () => { throw new Error('The formatted search should resolve without navigating to the phone route'); },
      }, '18764692701', {readyTimeout: 2200});
    });
    expect(result).toEqual({phone: '18764692701', title: 'Saved name', headerId: ''});
    await expect(page.locator('#directory input')).toHaveValue(searchValue);
  } finally { await app.close(); }
});
}

