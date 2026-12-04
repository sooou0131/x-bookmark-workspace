import { firefox } from 'playwright';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';

const poster = 'https://pbs.twimg.com/ext_tw_video_thumb/456/pu/img/poster.jpg';
const stream = 'https://video.twimg.com/ext_tw_video/456/pu/pl/master.m3u8';
const fixture = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;background:white;color:#0f1419;font:15px/20px Arial}main{max-width:600px;margin:auto}article{padding:16px;border:1px solid #eff3f4}video{width:160px}img{width:120px}</style></head><body><main><article data-testid="tweet"><div data-testid="User-Name"><span>Media test</span><span>@media</span></div><a href="https://x.com/media/status/456"><time datetime="2026-11-16">today</time></a><div data-testid="tweetText">Video source capture</div><div data-testid="videoPlayer"><video poster="${poster}"></video></div></article></main></body></html>`;
const server = createServer((_req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fixture);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
await mkdir('test-results/media',{recursive:true});
const browser = await firefox.launch({headless:true});
try {
  const context = await browser.newContext({viewport:{width:1360,height:960}});
  const errors = [], requests = [];
  const palettes = [['#b4cdd3','#496f78','#d8e4db'],['#debd9b','#9a6252','#ede2cf'],['#bfc9ab','#658076','#e6e6cf'],['#a8b8d3','#5c6b95','#e3dbed']];
  await context.route('https://pbs.twimg.com/**', async route=>{
    const url = new URL(route.request().url());
    const n = Number(url.pathname.match(/photo(\d+)/)?.[1] || 1);
    const [a,b,c] = palettes[n%4];
    const orig = url.searchParams.get('name') === 'orig';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${orig?1200:600}" height="${orig?800:600}" viewBox="0 0 600 600"><rect width="600" height="600" fill="${a}"/><circle cx="410" cy="180" r="100" fill="${c}"/><path d="M0 410 170 170 370 420 500 310 600 400V600H0Z" fill="${b}"/><path d="M0 520 200 420 420 530 600 440V600H0Z" fill="${c}"/><text x="28" y="565" font-family="sans-serif" font-size="24" fill="${b}">MEDIA ${n.toString().padStart(2,'0')}</text></svg>`;
    await route.fulfill({contentType:'image/svg+xml',body:svg});
  });
  await context.route('https://video.twimg.com/**', async route=>{
    const url = new URL(route.request().url()); requests.push(url.href);
    const name = url.pathname.split('/').at(-1);
    const headers = {'access-control-allow-origin':'*'};
    if(name==='master.m3u8') return route.fulfill({contentType:'application/vnd.apple.mpegurl',headers,body:'#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100000,RESOLUTION=320x180\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=640x360\nhigh.m3u8\n'});
    const file = name==='low.m3u8' ? 'high.m3u8' : name.endsWith('.mp4') ? 'clip.mp4' : name;
    await route.fulfill({headers,contentType:name.endsWith('.m3u8')?'application/vnd.apple.mpegurl':name.endsWith('.ts')?'video/mp2t':'video/mp4',body:await readFile(`tests/media-fixtures/${file}`)});
  });
  const page = await context.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript({path:'tests/gm-stub.js'});
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  const posts = [
    {id:'101',image:'https://pbs.twimg.com/media/photo1.jpg?name=small'},
    {id:'102',media:[2,3,4,5].map(i=>({type:'photo',url:`https://pbs.twimg.com/media/photo${i}.jpg?name=small`,alt:`Image ${i}`}))},
    {id:'456',image:poster},
    {id:'457',media:[{type:'gif',poster:'https://pbs.twimg.com/ext_tw_video_thumb/457/pu/img/poster.jpg',sources:[{url:'https://video.twimg.com/ext_tw_video/457/pu/vid/640x360/clip.mp4'}]}]},
    ...[6,7,8,9,10].map(i=>({id:String(200+i),image:`https://pbs.twimg.com/media/photo${i}.jpg?name=small`})),
    {id:'458',media:[{type:'video',poster:'https://pbs.twimg.com/ext_tw_video_thumb/458/pu/img/poster.jpg',sources:[]}]},
    {id:'999',text:'Text-only bookmark remains in the feed'},
  ].map((p,i)=>({url:`https://x.com/media/status/${p.id}`,author:'Media collection',handle:'@media',text:'',folderId:'starter',key:`starter:${p.id}`,savedAt:100000-i,...p}));
  await page.evaluate(posts=>localStorage.setItem('gm:x-bookmark-workspace.v1',JSON.stringify({revision:'media-test',backup:{format:'x-bookmark-workspace',version:1,folders:[{id:'starter',name:'保存',color:'#368dd6',size:100,position:null,createdAt:1,updatedAt:1}],posts,settings:{postView:'media'}}})),posts);
  await page.addScriptTag({path:'dist-userscript/x-bookmark-workspace.user.js'});
  await page.waitForFunction(()=>document.querySelector('#xbw-root')?.dataset.enabled==='true');
  const send = (type,payload={})=>page.evaluate(async({type,payload})=>{const r=await __xbwBrowser.runtime.sendMessage({channel:'xbw',type,...payload});if(!r.ok)throw Error(r.error);return r.data;},{type,payload});
  // A MediaSource URL is deliberately not persisted. The resource is matched by ID.
  await page.evaluate(async stream=>{document.querySelector('video').src=URL.createObjectURL(new Blob([]));await fetch(stream);},stream);
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('gm:x-bookmark-workspace.v1')).backup.posts.find(p=>p.id==='456').media?.[0]?.sources?.length===1);
  let snapshot=await send('snapshot');
  assert.equal(snapshot.posts.find(p=>p.id==='456').savedAt,99998);
  await send('openManager');
  const manager=page.locator('#xbw-userscript-manager');
  const tiles=manager.locator('.xbw-media-grid .xbw-media-tile');
  await tiles.first().waitFor();
  assert.equal(await tiles.count(),13,'every image and video is a separate gallery cell; text-only posts are omitted');
  const layout=await tiles.evaluateAll(items=>items.slice(0,4).map(el=>({x:el.offsetLeft,y:el.offsetTop,w:el.offsetWidth,h:el.offsetHeight})));
  assert.equal(layout[0].y,layout[2].y); assert.ok(layout[3].y>layout[0].y); assert.equal(layout[0].w,layout[0].h);
  await page.screenshot({path:'test-results/media/gallery-desktop.png'});
  await tiles.first().click();
  const viewer=manager.locator('.xbw-media-viewer');
  await viewer.locator('.xbw-media-quality').filter({hasText:'1,200 × 800'}).waitFor();
  assert.match(await viewer.locator('img').getAttribute('src'),/name=orig/);
  await viewer.getByRole('button',{name:'原寸で表示',exact:true}).click();
  assert.equal(await viewer.locator('.is-zoomed').count(),1);
  await viewer.getByRole('button',{name:'画面に合わせる',exact:true}).click();
  await page.screenshot({path:'test-results/media/photo-viewer.png'});
  await page.keyboard.press('ArrowRight');
  assert.match(await viewer.locator('img').getAttribute('src'),/photo2/);
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>!document.querySelector('#xbw-userscript-manager').shadowRoot.querySelector('.xbw-media-viewer').open);
  await manager.locator('[data-media-key="starter:457"]').click();
  let video=viewer.locator('video');
  assert.equal(await video.evaluate(v=>v.loop && v.muted),true,'animated GIF video loops without audio');
  await video.evaluate(v=>v.play());
  await page.waitForTimeout(250);
  assert.ok(await video.evaluate(v=>v.currentTime)>0,'direct video actually plays');
  await page.keyboard.press('Escape');
  assert.equal(await viewer.locator('video').count(),0,'closing removes and stops video');
  await manager.locator('[data-media-key="starter:456"]').click();
  video=viewer.locator('video');
  await video.evaluate(v=>v.play());
  await page.waitForFunction(()=>document.querySelector('#xbw-userscript-manager').shadowRoot.querySelector('.xbw-viewer-video')?.currentTime>0.2);
  assert.ok(requests.some(url=>url.endsWith('/high.m3u8')),'highest HLS rendition is selected');
  assert.equal(await video.evaluate(v=>v.videoWidth),640);
  await page.screenshot({path:'test-results/media/video-viewer.png'});
  await page.keyboard.press('Escape');
  await manager.locator('[data-media-key="starter:458"]').click();
  await viewer.getByText('動画の再生URLが未取得です。', {exact:false}).waitFor();
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:390,height:844});
  await tiles.first().scrollIntoViewIfNeeded();
  assert.ok(await manager.evaluate(el=>el.scrollWidth<=window.innerWidth),'mobile has no horizontal overflow');
  await page.screenshot({path:'test-results/media/gallery-mobile.png'});
  await tiles.first().click();
  assert.ok((await viewer.boundingBox()).width<=390);
  await page.screenshot({path:'test-results/media/photo-mobile.png'});
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:1360,height:960});
  await manager.getByRole('button',{name:'タイムライン表示',exact:true}).click();
  await manager.locator('.post-card').first().waitFor();
  assert.equal(await manager.locator('.post-card').count(),11,'all original text posts remain');
  assert.equal(await manager.locator('[data-post="starter:102"] .xbw-media-tile').count(),4,'feed includes all four images');
  await manager.getByRole('button',{name:'Xに戻る',exact:true}).click();
  await page.evaluate(()=>__testMenuCommands['新規フォルダを作成']());
  await page.locator('#xbw-root [data-action=cancel-new]').click();
  await page.locator('#xbw-root .free-stage [data-folder="starter"]').click();
  const folder=page.locator('#xbw-root #folder-dialog');
  await folder.getByRole('button',{name:'メディア表示',exact:true}).click();
  assert.equal(await folder.locator('.xbw-media-tile').count(),13);
  await folder.locator('.xbw-media-tile').first().click();
  await page.locator('#xbw-root .xbw-media-viewer[open]').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await folder.evaluate(el=>el.open),true,'nested viewer Escape returns to folder');
  await page.screenshot({path:'test-results/media/folder-gallery.png'});
  snapshot=await send('snapshot');
  assert.equal(snapshot.posts.length,11);
  assert.equal(snapshot.posts.find(p=>p.id==='456').savedAt,99998);
  assert.equal(errors.length,0,errors.join('\n'));
  console.log('PASS: legacy data, resource capture, 3-column gallery, original photos, four-photo feed, MP4 and highest HLS playback, cleanup, unavailable-video message, mobile, inline folder viewer.');
} finally { await browser.close(); server.close(); }
