// Optional browser acceptance: Node 20+, Playwright + Chromium, Python 3.9+.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { chromium } = require('playwright');

const root = path.join(__dirname,'..','task-flow','board');
const file = pathToFileURL(path.join(root,'index.html')).href;
const snapshot = (tasks = []) => ({version:1, tasks});
const ticket = {id:'TEST-1', title:'测试空状态', stage:'doing'};
let browser;
before(async () => { browser = await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}); });
after(async () => { await browser?.close(); });

async function open(t, width=1366, url=file) {
  const context=await browser.newContext({
    viewport:{width,height:850}, isMobile:width<500, hasTouch:width<500,acceptDownloads:true
  });
  const page=await context.newPage();
  page.setDefaultTimeout(6000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  context.on('request',r=>{
    if (!r.url().startsWith(url) && !r.url().startsWith('blob:')) errors.push('Unexpected outbound request: '+r.url());
  });
  t.after(async()=>{await context.close();assert.deepEqual(errors,[]);});
  await page.goto(url);
  return page;
}
function importData(page, data) {
  return page.setInputFiles('#file',{
    name:'board.json', mimeType:'application/json',
    buffer:Buffer.from(typeof data==='string'?data:JSON.stringify(data))
  });
}
const count = p => p.locator('.card').count();

test('demo, filters, cross-repo detail, and empty state', async t=>{
  const p=await open(t);
  assert.match(await p.innerText('#source'),/示例/);
  assert.equal(await count(p),9);
  await p.click('#attention');
  assert.equal(await count(p),2);
  await p.click('#reset');
  await p.selectOption('#repo','delivery-api');
  assert.equal(await count(p),1);
  await p.click('.card');
  assert.equal(await p.locator('#dialog .box').count(),2);
  await p.keyboard.press('Escape');
  await p.fill('#q','missing');
  assert.ok(await p.isVisible('#empty'));
  await p.click('#empty button');
  await p.fill('#q','task/SHOP-42');
  assert.equal(await count(p),1);
  await p.click('#reset');
  await p.selectOption('#order','oldest');
  assert.equal(await p.locator('.card').first().getAttribute('data-id'),'CART-16');
});

test('new local task, edit, drag, reload, download and restore on another device',async t=>{
  const p=await open(t);
  await p.click('#new');
  await p.fill('[name=id]', ticket.id);
  await p.fill('[name=title]', ticket.title);
  await p.click('#addRepo');
  await p.fill('[name=name]','front');
  await p.selectOption('[name=ci]','pass');
  await p.selectOption('[name=mr]','open');
  await p.fill('[name=url]','https://example.invalid/team/front/pull/1');
  await p.click('[type=submit]');
  assert.equal(await count(p),1);
  await p.dragAndDrop('.card','[data-stage=review]');
  await p.reload();
  await p.click('[data-stage=review] .card');
  assert.equal(await p.getAttribute('#dialog a','rel'),'noopener noreferrer');
  await p.click('#edit');
  await p.fill('[name=owner]','示例甲');
  await p.click('[type=submit]');
  const ready=p.waitForEvent('download');
  await p.click('#export');
  const download=await ready;
  const saved=JSON.parse(await fs.readFile(await download.path(),'utf8'));
  assert.equal(saved.tasks.length,1);
  assert.equal(saved.tasks[0].owner,'示例甲');
  assert.equal(saved.tasks[0].stage,'review');
  assert.equal(saved.tasks[0].repos[0].ci,'pass');
  const mobile=await open(t,390);
  await importData(mobile,saved);
  await mobile.tap('#confirm');
  assert.equal(await count(mobile),1);
  await mobile.tap('.card');
  await mobile.tap('#edit');
  await mobile.selectOption('[name=stage]','preview');
  await mobile.fill('[name=next]','打开样例页面，核对空状态');
  await mobile.tap('[type=submit]');
  assert.equal(await mobile.locator('[data-stage=preview] .card').count(),1);
});

test('reject unsafe links / bad snapshots, preserve original after cancel and inert user text',async t=>{
  const p=await open(t);
  await p.click('#start');
  for(const data of ['{', {version:2,tasks:[]},snapshot([ticket,ticket]),snapshot([{...ticket,stage:'bad'}]),
    snapshot([{...ticket,repos:[{name:'x',ci:'bad'}]}]),
    ...['javascript:alert(1)','https://a:b@example.invalid/a','https://example.invalid/a?token=x']
      .map(url=>snapshot([{...ticket,repos:[{name:'front',url}]}]))]){
    await importData(p,data);
    await p.waitForSelector('#dialog[open]');
    assert.equal(await p.innerText('#heading'),'未导入');
    await p.click('#close');
    assert.equal(await count(p),0);
  }
  await importData(p,snapshot([{...ticket,title:'<img src=x onerror=alert(1)>',repos:[{name:'a',ci:'pass'},{name:'b'}]}]));
  await p.click('#confirm');
  assert.equal(await p.locator('img').count(),0);
  assert.match(await p.innerText('.card'),/<img/);
  assert.match(await p.innerText('.check'),/未知/);
  await importData(p,snapshot());
  await p.click('#cancel');
  assert.equal(await count(p),1);
  await p.click('.card');
  await p.click('#edit');
  await p.fill('[name=title]','不应保存');
  p.once('dialog',d=>d.accept());
  await p.click('#cancel');
  assert.doesNotMatch(await p.innerText('.card'),/不应保存/);
});

test('phone uses vertical lanes, stage filter, no horizontal spill even on narrow screens',async t=>{
  const p=await open(t,320);
  await p.selectOption('#mobileStage','review');
  assert.equal(await count(p),2);
  await p.tap('.card');
  for(const selector of ['html','#dialog']) {
    assert.ok(await p.locator(selector).evaluate(el=>el.scrollWidth<=el.clientWidth));
  }
  await p.tap('#close');
  await p.tap('#new');
  await p.tap('#addRepo');
  assert.ok(await p.locator('#dialog').evaluate(el=>el.scrollWidth<=el.clientWidth));
});

test('loopback-only snapshot, conditional poll, stale notice, automatic recovery, and read-only UI', async t=>{
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'task-flow-'));
  const data=path.join(tmp,'board.json');
  const write = payload => fs.writeFile(data,JSON.stringify(payload));
  await write(snapshot([ticket]));
  const server=spawn(process.env.PYTHON||'python3',[path.join(root,'watch.py'),data],{stdio:['ignore','pipe','inherit']});
  t.after(async()=>{server.kill();await fs.rm(tmp,{recursive:true,force:true});});
  const [first]=await once(server.stdout,'data');
  const url=String(first).trim();
  assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/$/);
  const p=await open(t,390,url);
  await p.waitForSelector('.card');
  assert.match(await p.innerText('#source'),/只读/);
  assert.equal(await p.isVisible('#new'),false);
  assert.equal(await p.isVisible('#import'),false);
  assert.equal((await fetch(url+'snapshot')).status,404);
  assert.equal((await fetch(url+'snapshot',{headers:{Origin:'https://example.invalid','X-Task-Flow':'1'}})).status,403);
  assert.equal((await fetch(url+'board.json')).status,404);
  const res=await fetch(url+'snapshot',{headers:{'X-Task-Flow':'1'}});
  assert.equal(res.status,200);
  assert.equal((await fetch(url+'snapshot',{headers:{'X-Task-Flow':'1','If-None-Match':res.headers.get('etag')}})).status,304);
  await write(snapshot([{...ticket,title:'新记录'}]));
  await p.getByText('新记录',{exact:true}).waitFor();
  await p.tap('.card');
  await write(snapshot([{...ticket,stage:'bad'}]));
  await p.waitForSelector('#notice');
  assert.match(await p.innerText('#notice'),/旧记录/);
  assert.match(await p.innerText('#detailWarning'),/旧记录/);
  await p.tap('#close');
  assert.match(await p.innerText('.card'),/新记录/);
  await write(snapshot([{...ticket,title:'恢复读取'}]));
  await p.getByText('恢复读取',{exact:true}).waitFor();
  assert.equal(await p.isVisible('#notice'),false);
});

test('without MCP: link an existing item, validate its origin, keep local and Yunxiao IDs separate', async t=>{
  const p=await open(t,390);
  await p.selectOption('#mode','local');
  assert.equal(await count(p),5);
  await p.selectOption('#mode','yunxiao');
  assert.equal(await count(p),4);
  await p.tap('#new');
  assert.equal(await p.inputValue('[name=mode]'),'yunxiao');
  for(const [key,value] of Object.entries({id:'LINK-5',title:'测试人工关联',organizationId:'demo-org',projectId:'example',workItemId:'item5',
    ticketUrl:'https://devops.aliyun.com.example.invalid/project/example/req/item5'})){
    await p.fill('[name='+key+']',value);
  }
  await p.tap('[type=submit]');
  assert.match(await p.innerText('#error'),/直链/);
  await p.fill('[name=ticketUrl]','https://devops.aliyun.com/projex/project/example/req/item5');
  await p.tap('[type=submit]');
  assert.equal(await count(p),1);
  assert.match(await p.innerText('.card'),/仅关联/);
  await p.tap('.card');
  assert.match(await p.innerText('#dialog'),/未核实/);
  await p.tap('#edit');
  assert.ok(await p.isDisabled('[name=mode]'));
  assert.ok(await p.locator('[name=workItemId]').evaluate(el=>el.readOnly));
  await p.tap('#cancel');
  await p.selectOption('#mode','local');
  assert.equal(await count(p),0);
});

test('synthetic MCP projection → dry-run, scoped merge, stale/collision protection → watched snapshot', async t=>{
  const {execFileSync}=require('node:child_process');
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'task-flow-'));
  const board=path.join(tmp,'board.json'), feed=path.join(tmp,'read.json');
  const item={id:'work42',serialNumber:'SHOP-42',subject:'工单示例',space:{id:'shop'},
    status:{name:'等待产品确认'},url:'https://devops.aliyun.com/projex/project/shop/req/work42'};
  const input={organizationId:'example',projectId:'shop',readAt:'2026-03-01T10:00:00Z',items:[item]};
  const read=async()=>JSON.parse(await fs.readFile(board,'utf8'));
  const run=(write=true)=>execFileSync(process.env.PYTHON||'python3',
    ['-B',path.join(root,'yunxiao.py'),board,feed,...(write?['--write']:[])],{stdio:'pipe'});
  const original=snapshot([ticket]);
  await fs.writeFile(board,JSON.stringify(original));
  await fs.writeFile(feed,JSON.stringify(input));
  run(false);
  assert.deepEqual(await read(),original);
  const lock=path.join(tmp,'.board.json.task-flow.lock');
  await fs.mkdir(lock);
  assert.throws(()=>run(),/board locked/);
  assert.deepEqual(await read(),original);
  await fs.rmdir(lock);
  run();
  const initial=await read();
  assert.equal(initial.tasks.length,2);
  assert.deepEqual(initial.tasks[0],ticket);
  const cloud=initial.tasks[1];
  assert.equal(cloud.mode,'yunxiao');
  assert.equal(cloud.yunxiao.workItemId,'work42');
  cloud.stage='preview'; cloud.next='本地验收备注'; cloud.repos=[{name:'front',ci:'unknown'}];
  await fs.writeFile(board,JSON.stringify(initial));
  const server=spawn(process.env.PYTHON||'python3',[path.join(root,'watch.py'),board],{stdio:['ignore','pipe','inherit']});
  t.after(async()=>{server.kill();await fs.rm(tmp,{recursive:true,force:true});});
  const [first]=await once(server.stdout,'data');
  const p=await open(t,1366,String(first).trim());
  await p.waitForSelector('.card');
  await p.selectOption('#mode','yunxiao');
  assert.equal(await count(p),1);
  await p.click('.card');
  assert.match(await p.innerText('#dialog'),/等待产品确认/);
  const next={...input,readAt:'2026-03-01T12:00:00Z',items:[{...item,subject:'新标题',status:{name:'已验证'}}]};
  await fs.writeFile(feed,JSON.stringify(next));
  run();
  await p.getByText('新标题',{exact:true}).filter({visible:true}).last().waitFor();
  assert.match(await p.innerText('#dialog'),/已验证/);
  const result=await read();
  assert.equal(result.tasks.length,2);
  assert.equal(result.tasks[1].stage,'preview');
  assert.equal(result.tasks[1].next,cloud.next);
  assert.deepEqual(result.tasks[1].repos,cloud.repos);
  for (const bad of [input, {...next,projectId:'other'}, {...next,items:[item,item]},
    {...next,items:[{...item,id:'other',serialNumber:ticket.id}]},
    {...next,items:[{...item,url:'https://example.invalid/a'}]}]){
    await fs.writeFile(feed,JSON.stringify(bad));
    assert.throws(()=>run());
    assert.deepEqual(await read(),result);
  }
});

test('revising a checked commit cannot retain its old green CI',async t=>{
  const p=await open(t);
  await importData(p,snapshot([{...ticket,repos:[{name:'backend',ci:'pass',commit:'abc1234'}]}]));
  await p.click('#confirm'); await p.click('.card'); await p.click('#edit');
  await p.fill('[name=commit]','1111111');
  assert.equal(await p.inputValue('[name=ci]'),'unknown');
  await p.click('[type=submit]');
  assert.match(await p.innerText('.card'),/CI 未知/);
});

test('direct testing needs no MR; production review uses the same task and fresh checks',async t=>{
  const p=await open(t,390);
  const repo={name:'front',branch:'fix/TEST-1',target:'stg',commit:'abcd123',ci:'pass',mr:'none'};
  await importData(p,snapshot([{...ticket,stage:'preview',repos:[repo]}]));
  await p.tap('#confirm');
  await p.tap('#attention');
  assert.equal(await count(p),0);
  await p.tap('#reset');
  await p.tap('.card');
  await p.tap('#edit');
  assert.match(await p.innerText('#editor'),/直合提测/);
  await p.fill('[name=target]','master');
  assert.equal(await p.inputValue('[name=branch]'),repo.branch);
  assert.equal(await p.inputValue('[name=ci]'),'unknown');
  assert.equal(await p.inputValue('[name=commit]'),'');
  assert.equal(await p.inputValue('[name=mr]'),'unknown');
  await p.selectOption('[name=stage]','review');
  await p.fill('[name=commit]',repo.commit);
  await p.selectOption('[name=ci]','pass');
  await p.selectOption('[name=mr]','open');
  await p.fill('[name=url]','https://example.invalid/team/front/pull/42');
  await p.tap('[type=submit]');
  const ready=p.waitForEvent('download');
  await p.tap('#export');
  const download=await ready;
  const data=JSON.parse(await fs.readFile(await download.path(),'utf8'));
  assert.equal(data.version,1);
  assert.equal(data.tasks.length,1);
  assert.equal(data.tasks[0].stage,'review');
  assert.deepEqual(data.tasks[0].repos,[{...repo,target:'master',mr:'open',url:'https://example.invalid/team/front/pull/42'}]);
});

test('first entry keeps results; changing a new or saved target clears only its own results',async t=>{
  const p=await open(t);
  await p.click('#new');
  await p.fill('[name=id]',ticket.id);
  await p.fill('[name=title]',ticket.title);
  await p.click('#addRepo');
  await p.fill('[name=name]','rooms');
  await p.fill('[name=branch]','fix/TEST-1');
  const branch='[name=target]', link='https://example.invalid/rooms/pull/1';
  const results=async()=>{
    await p.selectOption('[name=ci]','pass');
    await p.selectOption('[name=mr]','merged');
    await p.fill('[name=url]',link);
  };
  async function check(commit,ci,mr,url) {
    for (const [name,value] of Object.entries({branch:'fix/TEST-1',commit,ci,mr,url})) {
      assert.equal(await p.inputValue('[name='+name+']'),value,name);
    }
  }
  await results();
  await p.locator(branch).pressSequentially('stg');
  await p.locator('[name=commit]').pressSequentially('abcd123');
  await p.fill(branch,'stg ');
  await check('abcd123','pass','merged',link);
  await p.fill(branch,'master');
  await check('','unknown','unknown','');
  await p.fill('[name=commit]','1111111');
  await results();
  await p.fill('[name=commit]','2222222');
  await check('2222222','unknown','merged',link);
  await results();
  await p.click('[type=submit]');
  await p.click('.card');
  await p.click('#edit');
  await p.fill(branch,'master');
  await check('2222222','pass','merged',link);
  await p.fill(branch,'stg');
  await check('','unknown','unknown','');
});

test('save keeps filters and offers the changed task when it no longer matches',async t=>{
  const p=await open(t,320);
  const repos=[{name:'rooms'}];
  await importData(p,snapshot([{...ticket,repos,blocked:'等确认'}, {...ticket,id:'TEST-2',repos}]));
  await p.tap('#confirm');
  await p.selectOption('#mode','local');
  await p.selectOption('#repo','rooms');
  await p.selectOption('#mobileStage','doing');
  await p.selectOption('#order','oldest');
  await p.fill('#q','测试');
  await p.tap('#attention');
  async function filters() {
    for(const [key,value] of Object.entries({mode:'local',repo:'rooms',mobileStage:'doing',order:'oldest',q:'测试'})) {
      assert.equal(await p.inputValue('#'+key),value);
    }
    assert.equal(await p.getAttribute('#attention','aria-pressed'),'true');
  }
  await p.tap('.card'); await p.tap('#edit');
  await p.fill('[name=next]','请确认');
  await p.tap('[type=submit]');
  await filters();
  assert.equal(await count(p),1);
  assert.equal(await p.isVisible('#outsideFilter'),false);
  await p.tap('.card'); await p.tap('#edit');
  await p.fill('[name=blocked]','');
  await p.tap('[type=submit]');
  await filters();
  assert.equal(await count(p),0);
  assert.match(await p.innerText('#outsideFilter'),/已保存.*查看任务/s);
  await p.tap('#outsideFilter button');
  assert.equal(await p.innerText('#heading'),ticket.id);
  assert.match(await p.innerText('#dialog'),/请确认/);
  await p.tap('#close');
  await p.tap('#reset');
  assert.equal(await p.isVisible('#outsideFilter'),false);
  assert.equal(await count(p),2);
});

test('loopback watcher starts and serves the board and snapshot without reverse DNS',async t=>{
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'task-flow-'));
  t.after(()=>fs.rm(tmp,{recursive:true,force:true}));
  const data=path.join(tmp,'board.json');
  const expected=snapshot([ticket]);
  await fs.writeFile(data,JSON.stringify(expected));
  const noDNS=`
import runpy, socket, sys
def unavailable(*args, **kwargs):
    raise AssertionError("loopback startup must not resolve hostnames")
socket.getfqdn = unavailable
sys.argv.pop(0)
runpy.run_path(sys.argv[0], run_name="__main__")
`;
  const server=spawn(process.env.PYTHON||'python3',['-B','-c',noDNS,path.join(root,'watch.py'),data],
                     {stdio:['ignore','pipe','inherit']});
  t.after(()=>server.kill());
  const signal=AbortSignal.timeout(7000);
  const [first]=await once(server.stdout,'data',{signal});
  const url=String(first).trim();
  assert.match(url,/^http:\/\/127\.0\.0\.1:[1-9]\d*\/$/);
  const page=await fetch(url,{signal});
  assert.equal(page.status,200);
  assert.match(await page.text(),/data-watch="true"/);
  const res=await fetch(url+'snapshot',{headers:{'X-Task-Flow':'1'},signal});
  assert.equal(res.status,200);
  assert.deepEqual(await res.json(),expected);
});
