// Runs with local Chromium/Playwright, no external services.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const root=path.join(__dirname,'..','task-flow','board');
const file=pathToFileURL(path.join(root,'index.html')).href;
const sample={id:'ROOMS-17', title:'批量登记（合成样例）', stage:'doing'};
const logged=[
  {at:'2026-12-14T10:00:00Z',kind:'start',source:'tracker',summary:'核对实际分支，补登记同一张任务卡'},
  {at:'2026-12-14T10:15:00Z',kind:'check',source:'manual',
    summary:'本机合成用例已过，不代表用户已验收',
    evidence:'隔离环境回读 4 条'},
  {at:'2026-12-14T10:25:00Z',kind:'rework',source:'tracker',summary:'复验需要返工',
    from:'preview',to:'doing'}
];
let browser;
before(async()=>{browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH});});
after(async()=>{await browser?.close();});
async function open(t,{width=1366,url=file}={}) {
  const context=await browser.newContext({
    viewport:{width,height:820},isMobile:width<500,hasTouch:width<500,acceptDownloads:true
  });
  const page=await context.newPage();
  page.setDefaultTimeout(6000);
  const errors=[],outbound=[];
  page.on('pageerror',e=>errors.push(e.message));
  context.on('request',r=>{
    if (!(r.url().startsWith('blob:') || r.url()===url || r.url()===url+'snapshot')) outbound.push(r.url());
  });
  t.after(async()=>{await context.close();assert.deepEqual(errors,[]);assert.deepEqual(outbound,[]);});
  await page.goto(url);
  return page;
}
const body = (...tasks) => ({version:1,tasks});
function load(page, payload) {
  return page.setInputFiles('#file',{
    name:'board.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(payload))
  });
}
async function download(page, selector) {
  const event=page.waitForEvent('download');
  await page.click(selector);
  const d=await event;
  return {name:d.suggestedFilename(), content:await fs.readFile(await d.path(),'utf8')};
}

test('390px: focus the task log, read, then export only its chronological safetext', async t=>{
  const p=await open(t,{width:390});
  const crafted={at:'2026-12-14T10:30:00Z',kind:'decision',source:'manual',
    summary:"前台文本保留：<img src=x onerror=alert(1)> [伪链接](javascript:alert(0))"}
  const history=[...logged,crafted];
  await load(p,body({
    ...sample,
    mode:'yunxiao',
    yunxiao:{organizationId:'fixture-org',projectId:'fixture-proj',workItemId:'fixture-17',
      url:'https://devops.aliyun.com/projex/project/fixture-proj/req/fixture-17'},
    next:'不要带出我的私人备注：/tmp/private-fixture/限内部业务条目',
    owner:'内部经办人',
    repos:[{name:'private-fixture-repo',branch:'feat/private-fixture'}],
    history
  },
    {id:'TEST-88',title:'看板中另一张卡',stage:'doing',history:[{...logged[0],summary:'别导出我'}]}));
  await p.tap('#confirm');
  await p.tap('.card[data-id=ROOMS-17]');
  assert.equal(await p.locator('#flowLog').getAttribute('open'),null);
  await p.tap('#flowLog summary');
  assert.equal(await p.locator('#flowLog .log-list li').count(),4);
  assert.match(await p.locator('#flowLog .log-list li').first().innerText(),/流程决策/);
  assert.match(await p.locator('#flowLog').innerText(),/待验收 → 开发中/);
  assert.match(await p.locator('#flowLog').innerText(),/人工记录/);
  assert.equal(await p.locator('#flowLog img, #flowLog a').count(),0);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),390);
  const result=await download(p,'#exportHistory');
  assert.match(result.name,/\.md$/);
  assert.match(result.content,/^# Task Flow 流程日志/m);
  assert.ok(result.content.indexOf('登记同一张任务卡')<result.content.indexOf('复验需要返工'));
  assert.match(result.content,/来源：人工记录/);
  assert.match(result.content,/阶段：待验收 → 开发中/);
  assert.match(result.content,/依据：隔离环境回读 4 条/);
  assert.ok(result.content.includes('\\<img'));
  assert.ok(result.content.includes('\\[伪链接\\]\\('));
  assert.doesNotMatch(result.content,/不要带出我的私人备注|别导出我|看板中另一张卡|ROOMS-17|合成样例|private-fixture|example-fixture|限内部业务条目|内部经办人|devops\.aliyun\.com/);
});

test('old version-1 payload has an empty state; saves retain existing logs and record only real UI moves',async t=>{
  const p=await open(t);
  await load(p,body(sample)); await p.click('#confirm');
  await p.click('.card'); await p.click('#flowLog summary');
  assert.match(await p.locator('#flowLog').innerText(),/还没有流程记录/);
  assert.ok(await p.locator('#exportHistory').isDisabled());
  await p.click('#close');
  await load(p,body({...sample,history:logged})); await p.click('#confirm');
  await p.click('.card'); await p.click('#edit');
  await p.fill('[name=owner]','示例经理');
  await p.click('[type=submit]');
  let data=JSON.parse((await download(p,'#export')).content);
  assert.deepEqual(data.tasks[0].history,logged);
  await p.click('.card'); await p.click('#edit');
  await p.fill('[name=blocked]','不得进流程日志的原始阻塞句');
  await p.click('[type=submit]');
  await p.click('.card'); await p.click('#edit');
  await p.fill('[name=blocked]','');
  await p.fill('[name=next]','合成页面已可试，等待验收');
  await p.selectOption('[name=stage]','preview');
  await p.click('[type=submit]');
  await p.reload();
  await p.click('.card'); await p.click('#flowLog summary');
  assert.equal(await p.locator('.log-list li').count(),6);
  const md=await download(p,'#exportHistory');
  assert.match(md.content,/阶段：开发中 → 待验收/);
  assert.match(md.content,/在本机看板标记为受阻/);
  assert.doesNotMatch(md.content,/不得进流程日志的原始阻塞句/);
  await p.click('#close');
  data=JSON.parse((await download(p,'#export')).content);
  assert.deepEqual(data.tasks[0].history.slice(0,3),logged);
});

test('reject entire snapshot if a history record is unsafe, malformed, too long or out of order',async t=>{
  const p=await open(t);
  await load(p,body(sample)); await p.click('#confirm');
  const variants=[
    [{...logged[0],cause:'未知字段'}],
    [{...logged[0],kind:'__proto__'}],
    [{...logged[0],source:'cloud'}],
    [{...logged[0],summary:'后续步骤\n含内嵌新行'}],
    [{...logged[0],summary:'本地报告在 /tmp/private-dir'}],
    [{...logged[0],summary:'请核 密钥：示例占位符'}],
    [{...logged[0],summary:'请核token=示例占位符'}],
    [{...logged[0],summary:'请核 synthetic@example.com'}],
    [{...logged[0],summary:'参见 https://example.invalid/private'}],
    [{...logged[0],summary:'下一步',evidence:'a'.repeat(161)}],
    [{...logged[2],from:undefined}],
    [{...logged[2],to:'preview'}],
    [{...logged[0],at:'2026-02-30T00:00:00Z'}],
    [logged[1],logged[0]],
    Array(101).fill(logged[0]),
  ];
  for (const history of variants) {
    await load(p,body({...sample,title:'不应覆盖原数据',history}));
    await p.waitForSelector('#dialog[open]');
    assert.equal(await p.innerText('#heading'),'未导入');
    await p.click('#close');
    assert.match(await p.locator('.card').innerText(),/合成样例/);
  }
});

test('readonly local watch adapts while history is open and can still download Markdown',async t=>{
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'task-flow-history-'));
  const board=path.join(tmp,'board.json');
  await fs.writeFile(board,JSON.stringify(body({...sample,history:logged.slice(0,1)})));
  const watcher=spawn(process.env.PYTHON||'python3',['-B',path.join(root,'watch.py'),board,'--port','0']);
  t.after(async()=>{if(watcher.exitCode===null) watcher.kill('SIGTERM');await fs.rm(tmp,{recursive:true,force:true});});
  const [first]=await once(watcher.stdout,'data');
  const local=String(first).match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];
  assert.ok(local,String(first));
  const p=await open(t,{url:local});
  await p.click('.card'); await p.click('#flowLog summary');
  assert.equal(await p.locator('#edit').count(),0);
  await fs.writeFile(board,JSON.stringify(body({...sample,history:logged})));
  await p.waitForFunction(()=>document.querySelectorAll('#flowLog .log-list li').length===3);
  assert.ok(await p.locator('#exportHistory').isVisible());
  assert.match((await download(p,'#exportHistory')).content,/复验需要返工/);
});

const boundRepo={
  name:'rooms',branch:'feat/ROOMS-17',target:'stg',
  commit:'abc1234',ci:'pass',mr:'open',url:'https://example.invalid/pull/1',
  identity:'1a'.repeat(32),workspace:'3c'.repeat(32)
};
test('mobile: a tracker archive with no commit still needs an explicit handoff; checks survive export',async t=>{
  const {name,branch,identity}=boundRepo;
  const history=[
    {at:'2026-01-01T10:00:00Z',kind:'check',source:'manual',
      summary:'目标环境实测：打开筛选。仅隔离验证：批量保存。未测及原因：线上会发通知。'},
    {at:'2026-01-01T10:02:00Z',kind:'stage',source:'tracker',summary:'本次约定的交付范围已确认完成',
      from:'doing',to:'archived'}
  ];
  const task={...sample,stage:'archived',repos:[{name,branch,identity}],history};
  for(const width of [320,390]) {
    const p=await open(t,{width});
    await load(p,body(task)); await p.tap('#confirm');
    await p.tap('.card'); await p.tap('#flowLog summary');
    const log=(await download(p,'#exportHistory')).content;
    assert.ok(log.includes(history[0].summary));
    assert.ok(!log.includes(identity));
    await p.tap('#edit');
    await p.selectOption('[name=stage]','doing'); await p.tap('[type=submit]');
    assert.equal(await p.isVisible('#dialog[open]'),true);
    assert.match(await p.innerText('#error'),/原分支/);
    assert.equal(await p.evaluate(()=>document.querySelector('#dialog').scrollWidth<=document.querySelector('#dialog').clientWidth),true);
    p.once('dialog',dialog=>dialog.accept()); await p.tap('#cancel');
    assert.deepEqual(JSON.parse((await download(p,'#export')).content).tasks[0],task);
  }
});

test('archived delivery cannot be reopened by drag or edit, but a plain card can be moved',async t=>{
  const p=await open(t);
  const task={...sample,stage:'archived',repos:[{...boundRepo,mr:'merged'}],history:logged};
  const exported=async()=>JSON.parse((await download(p,'#export')).content).tasks[0];
  await load(p,body(task)); await p.click('#confirm');
  await p.dragAndDrop('.card','[data-stage=doing]');
  await p.locator('#toast').filter({hasText:'上次的交付记录'}).waitFor({state:'visible'});
  assert.deepEqual(await exported(),task);
  await p.click('.card'); await p.click('#edit');
  await p.selectOption('[name=stage]','preview');
  await p.click('[type=submit]');
  assert.match(await p.locator('#error').innerText(),/原分支/);
  p.once('dialog',dialog=>dialog.accept());
  await p.click('#cancel');
  assert.deepEqual(await exported(),task);

  await load(p,body({...sample,stage:'archived'})); await p.click('#confirm');
  await p.dragAndDrop('.card','[data-stage=doing]');
  const plain=await exported();
  assert.equal(plain.stage,'doing');
  assert.equal(plain.history.at(-1).source,'manual');
});

test('manual rework on a single repo preserves its target and opaque binding but invalidates old release evidence',async t=>{
  const p=await open(t);
  const task={...sample,stage:'preview',repos:[boundRepo],history:logged};
  await load(p,body(task)); await p.click('#confirm');
  await p.click('.card'); await p.click('#edit');
  assert.equal(await p.locator('[name=identity],[name=workspace]').count(),0);
  await p.fill('[name=owner]','合成验收者');
  await p.click('[type=submit]');
  let json=JSON.parse((await download(p,'#export')).content);
  assert.equal(json.tasks[0].repos[0].identity,boundRepo.identity);
  assert.equal(json.tasks[0].repos[0].workspace,boundRepo.workspace);
  await p.click('.card'); await p.click('#edit');
  await p.selectOption('[name=stage]','doing');
  await p.click('[type=submit]');
  await p.click('[data-stage=doing] .card');
  assert.match(await p.locator('#dialog').innerText(),/未知/);
  assert.doesNotMatch(await p.locator('#dialog').innerText(),new RegExp(boundRepo.identity+'|'+boundRepo.workspace));
  assert.equal(await p.locator('#dialog a').count(),0);
  await p.click('#flowLog summary');
  const result=await download(p,'#exportHistory');
  assert.match(result.content,/依据：旧提交 abc1234/);
  assert.doesNotMatch(result.content,new RegExp(boundRepo.identity+'|'+boundRepo.workspace+'|example\\.invalid'));
  await p.click('#close');
  json=JSON.parse((await download(p,'#export')).content);
  assert.deepEqual(json.tasks[0].repos,[{
    name:boundRepo.name,branch:boundRepo.branch,target:boundRepo.target,identity:boundRepo.identity,workspace:boundRepo.workspace
  }]);
  assert.deepEqual(
    {from:json.tasks[0].history.at(-1).from,to:json.tasks[0].history.at(-1).to},
    {from:'preview',to:'doing'}
  );
});

test('manual multi-repo rework is prevented without losing checks, and changing alias does not inherit binding',async t=>{
  const p=await open(t);
  const clone={...boundRepo,name:'billing',branch:'feat/billing',identity:'2b'.repeat(32)};
  const task={...sample,stage:'review',repos:[boundRepo,clone]};
  await load(p,body(task)); await p.click('#confirm');
  await p.click('.card'); await p.click('#edit');
  await p.selectOption('[name=stage]','doing');
  await p.click('[type=submit]');
  assert.match(await p.locator('#error').innerText(),/多个仓库.*指定要返工的仓库/);
  p.once('dialog',dialog=>dialog.accept());
  await p.click('#cancel');
  const json=JSON.parse((await download(p,'#export')).content);
  assert.deepEqual(json.tasks[0],task);
  await p.click('.card'); await p.click('#edit');
  await p.locator('[name=name]').first().fill('rooms-alias-renamed');
  await p.click('[type=submit]');
  const revised=JSON.parse((await download(p,'#export')).content).tasks[0].repos;
  assert.equal(revised[0].identity,undefined);
  assert.equal(revised[0].workspace,undefined);
  assert.equal(revised[1].identity,clone.identity);
  assert.equal(revised[1].workspace,clone.workspace);
  for (const identity of ['A'.repeat(64),'0'.repeat(63),'g'.repeat(64)]) {
    await load(p,body({...sample,repos:[{...boundRepo,identity}]}));
    // File reads are asynchronous: a closed dialog may still have the previous heading.
    const rejection=p.locator('#dialog[open]').filter({hasText:'绑定格式不合法'});
    await rejection.waitFor({state:'visible'});
    assert.equal(await rejection.locator('#heading').innerText(),'未导入');
    assert.equal(await rejection.locator('#confirm').count(),0);
    await p.click('#close');
  }
  assert.deepEqual(JSON.parse((await download(p,'#export')).content).tasks[0].repos,revised);
  await p.click('.card'); await p.click('#edit');
  await p.locator('[name=branch]').nth(1).fill('feat/moved');
  await p.click('[type=submit]');
  const changed=JSON.parse((await download(p,'#export')).content).tasks[0].repos[1];
  assert.equal(changed.branch,'feat/moved');
  assert.equal(changed.identity,undefined);
  assert.equal(changed.workspace,undefined);
});
