import { firefox } from 'playwright';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const base = await readFile('tests/fixture.html', 'utf8');
const styles = `
body{background:var(--ref-bg,#fff);color:var(--ref-text,#0f1419);font:15px/20px -apple-system,BlinkMacSystemFont,Arial,sans-serif}
.center{background:var(--ref-bg,#fff);border-color:var(--ref-line,#eff3f4)}
article,.top{border-color:var(--ref-line,#eff3f4)}.body{line-height:20px}.handle,time,.actions{color:var(--ref-secondary,#536471)}
.right div{background:var(--ref-soft,#f7f9f9);border:1px solid var(--ref-line,#eff3f4)}
@media(max-width:600px){.layout{display:block}.left,.right{display:none}.center{width:100%}}
`;
const fixture = base.replace('</style>', styles + '</style>');
const server = createServer((_req, res) => {res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fixture);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
await mkdir('test-results/x-native',{recursive:true});
const browser = await firefox.launch({headless:true});
try {
  const page = await browser.newPage({viewport:{width:1440,height:900}});
  const errors=[];
  page.on('pageerror', e=>errors.push(e.message));
  await page.addInitScript({path:'tests/gm-stub.js'});
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  const original = await page.locator('main.center').evaluate(e=>{const s=getComputedStyle(e);return {color:s.color,background:s.backgroundColor,border:s.borderLeftColor,font:s.fontFamily,width:e.getBoundingClientRect().width};});
  await page.addScriptTag({path:'dist-userscript/x-bookmark-workspace.user.js'});
  await page.waitForFunction(()=>window.__testMenuCommands?.['新規フォルダを作成']);
  await page.evaluate(()=>window.__testMenuCommands['新規フォルダを作成']());
  await page.locator('#xbw-root #new-folder').fill('デザイン資料');
  const snapshot = async()=>page.evaluate(async()=>(await __xbwBrowser.runtime.sendMessage({channel:'xbw',type:'snapshot'})).data);
  const savedBefore = await snapshot();
  const themes = {
    light:{bg:'#ffffff',text:'#0f1419',secondary:'#536471',line:'#eff3f4',soft:'#f7f9f9'},
    dark:{bg:'#000000',text:'#e7e9ea',secondary:'#71767b',line:'#2f3336',soft:'#16181c'},
    dim:{bg:'#15202b',text:'#f7f9f9',secondary:'#8b98a5',line:'#38444d',soft:'#1e2732'},
  };
  const setTheme=async (mode)=>{
    await page.evaluate(({mode,colors})=>{document.body.dataset.theme=mode;for(const[k,v]of Object.entries(colors)) document.body.style.setProperty('--ref-'+k,v);},{mode,colors:themes[mode]});
    await page.waitForFunction(m=>document.querySelector('#xbw-root').dataset.theme===m,mode);
  };
  const measurements={};
  for(const mode of ['light','dark','dim']) {
    await setTheme(mode);
    assert.equal(await page.locator('#xbw-root #new-folder').inputValue(),'デザイン資料');
    assert.equal(await page.locator('#xbw-root #new-folder').evaluate(e=>e===e.getRootNode().activeElement),true,'theme preserves focus');
    measurements[mode]=await page.locator('#xbw-root').evaluate(e=>{const s=getComputedStyle(e);return {theme:e.dataset.theme,surface:s.getPropertyValue('--surface'),text:s.color,font:s.fontFamily,size:s.fontSize};});
    assert.equal(measurements[mode].surface.trim(),`rgb(${parseInt(themes[mode].bg.slice(1,3),16)}, ${parseInt(themes[mode].bg.slice(3,5),16)}, ${parseInt(themes[mode].bg.slice(5,7),16)})`);
    await page.screenshot({path:`test-results/x-native/overlay-${mode}.png`});
  }
  assert.deepEqual(await snapshot(),savedBefore,'theme changes never write user data');
  await page.getByRole('button',{name:'キャンセル',exact:true}).click();
  await page.locator('#xbw-root [data-action="manager"]').click();
  await page.locator('#xbw-userscript-manager .app-shell').waitFor();
  for(const mode of ['light','dark','dim']) {
    await setTheme(mode);
    await page.waitForFunction(m=>document.querySelector('#xbw-userscript-manager').dataset.theme===m,mode);
    await page.screenshot({path:`test-results/x-native/manager-${mode}.png`});
  }
  await page.locator('#xbw-userscript-manager [data-nav="settings"]').click();
  await page.screenshot({path:'test-results/x-native/settings-dim.png'});
  assert.equal(await page.locator('#setting-holdMs option').count(),5);
  assert.equal(await page.locator('#setting-exitOnBlankClick').isChecked(),true);
  await page.setViewportSize({width:320,height:780});
  await page.screenshot({path:'test-results/x-native/settings-320.png',fullPage:true});
  assert.ok(await page.locator('#xbw-userscript-manager').evaluate(e=>e.scrollWidth<=320),'manager has no horizontal overflow');
  await page.locator('#xbw-userscript-manager .vm-close').click();
  await page.evaluate(()=>window.__testMenuCommands['新規フォルダを作成']());
  await page.locator('#xbw-root #new-folder').fill('長いフォルダ名の表示確認');
  await page.screenshot({path:'test-results/x-native/form-320.png'});
  const formBox=await page.locator('#xbw-root .new-form').boundingBox();
  assert.ok(formBox.x>=0 && formBox.x+formBox.width<=320);
  await page.getByRole('button',{name:'キャンセル',exact:true}).click();
  await page.keyboard.press('s');
  await page.setViewportSize({width:1440,height:900});
  await setTheme('light');
  await page.waitForTimeout(260);
  const after=await page.locator('main.center').evaluate(e=>{const s=getComputedStyle(e);return {color:s.color,background:s.backgroundColor,border:s.borderLeftColor,font:s.fontFamily,width:e.getBoundingClientRect().width};});
  assert.deepEqual(after,original,'X original styles remain unchanged');
  assert.deepEqual(errors,[]);
  await writeFile('test-results/x-native/measurements.json',JSON.stringify(measurements,null,2));
  console.log('Theme tests passed: live light/dark/Dim, preserved input/focus/data, both shadow roots, 320px, unchanged X styles.');
}finally{await browser.close();server.close();}
