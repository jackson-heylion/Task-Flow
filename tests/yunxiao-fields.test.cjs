const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');

const boardDir = path.join(__dirname, '..', 'task-flow', 'board');
const py = process.env.PYTHON || 'python3';
function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-fields-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const board = path.join(root, 'board.json'), feed = path.join(root, 'read.json'), repo = path.join(root, 'repo');
  const env = {...process.env};
  for (const key of Object.keys(env)) if (key.startsWith('GIT_')) delete env[key];
  const git = spawnSync('git', ['init','-q','-b','feat/example',repo], {env});
  assert.equal(git.status, 0);
  const item = (id, type) => ({id, serialNumber:'SIM-'+id, subject:'示例 '+id,
    space:{id:'project'}, status:{name:'处理中'}, details:{type,assignee:'经办甲',sprintId:'sprint'}});
  const parent = item('parent','需求'), child = item('child','开发任务');
  Object.assign(child.details, {parentId:parent.id,leaderHours:4,personalHours:4,estimatedHours:4,effortHours:4});
  child.alerts = [];
  const input = {organizationId:'org',projectId:'project',readAt:'2026-01-01T00:00:00Z',items:[parent,child]};
  const read = () => JSON.parse(fs.readFileSync(board)).tasks;
  const run = (script,args,code=0) => {
    const r = spawnSync(py, ['-B',path.join(boardDir,script),...args], {encoding:'utf8',env});
    assert.equal(r.status,code,r.stdout+r.stderr);
    return r.stdout+r.stderr;
  };
  const merge = (code=0,write=true) => {
    fs.writeFileSync(feed,JSON.stringify(input));
    return run('yunxiao.py',[board,feed,...(write?['--write']:[])],code);
  };
  const track = (action,args=[],code=0) => run('track.py',[action,'--board',board,'--id','SIM-child',
    ...(action!=='status'?['--yunxiao','org/project/child','--repo',repo,'--repo-name','web']:[]),...args],code);
  return {root,board,repo,parent,child,input,read,merge,track};
}

test('cloud fields survive scoped refresh, missing URLs are valid, mismatched links and stale reads are atomic',t=>{
  const {board,child,input,merge,read} = setup(t);
  merge(0,false);
  assert.ok(!fs.existsSync(board));
  merge();
  const tasks = read();
  tasks[1] = {...tasks[1],stage:'preview',owner:'本地跟进人',next:'保留验收步骤',
    repos:[{name:'web',commit:'abc1234',ci:'pass'}],history:[]};
  tasks.push({id:'unrelated',title:'其他任务',stage:'doing'});
  fs.writeFileSync(board,JSON.stringify({version:1,tasks}));
  input.readAt='2026-01-02T00:00:00Z';
  Object.assign(child.details,{assignee:'经办乙',leaderHours:0,personalHours:0});
  delete child.details.parentId;
  child.alerts=['迭代待核对','两列工时待估'];
  input.items=[child];
  merge();
  const updated = read();
  for(const key of ['owner','next','repos','history','stage'])assert.deepEqual(updated[1][key],tasks[1][key]);
  assert.deepEqual(updated[0],tasks[0]);
  assert.deepEqual(updated[2],tasks[2]);
  assert.equal(updated[1].yunxiao.details.leaderHours,0);
  assert.equal(updated[1].yunxiao.details.assignee,'经办乙');
  assert.equal(updated[1].updatedAt,input.readAt);
  const unchanged = fs.readFileSync(board);
  merge();
  assert.deepEqual(fs.readFileSync(board),unchanged);
  for(const url of [
    'https://devops.aliyun.com/projex/project/other/task/child',
    'https://devops.aliyun.com/projex/project/project/task/parent',
    'https://devops.aliyun.com/projex/task/child?view=demo'
  ]) {
    child.url=url;
    assert.match(merge(2),/直链/);
    assert.deepEqual(fs.readFileSync(board),unchanged);
  }
  delete child.url;
  input.readAt='2026-01-01T00:00:00Z';
  assert.match(merge(2),/stale/);
  assert.deepEqual(fs.readFileSync(board),unchanged);
  input.readAt='2026-01-03T00:00:00Z';
  for(const value of [-1,'4',true]) {
    child.details.leaderHours=value;
    assert.match(merge(2),/工时/);
    assert.deepEqual(fs.readFileSync(board),unchanged);
  }
  child.details.leaderHours=0;
  child.url='https://devops.aliyun.com/projex/task/SIM-child';
  merge();
  assert.equal(read()[1].yunxiao.url,child.url);
});

test('native sprint projection distinguishes assigned, unverified and confirmed unassigned',t=>{
  const {child,parent,input,merge,read,board}=setup(t);
  delete child.details.sprintId;
  child.sprint={id:' sprint-42 ',name:' 十二月第 2 迭代 '};
  merge();
  assert.equal(read()[1].yunxiao.details.sprintId,'sprint-42');
  assert.equal(read()[1].yunxiao.details.sprint,'十二月第 2 迭代');
  assert.equal(read()[0].yunxiao.details.sprintId,'sprint');
  input.items=[child];
  input.readAt='2026-01-02T00:00:00Z';
  child.sprint={id:'sprint-43',name:null};
  merge();
  assert.equal(read()[1].yunxiao.details.sprintId,'sprint-43');
  assert.ok(!Object.hasOwn(read()[1].yunxiao.details,'sprint'));
  input.readAt='2026-01-03T00:00:00Z';
  delete child.sprint;
  merge();
  for(const k of ['sprintId','sprint']) assert.ok(!Object.hasOwn(read()[1].yunxiao.details,k));
  input.readAt='2026-01-04T00:00:00Z';
  child.sprint={id:'EMPTY_VALUE',name:null};
  merge();
  assert.ok(!Object.hasOwn(read()[1].yunxiao.details,'sprint'));
  input.readAt='2026-01-05T00:00:00Z';
  child.sprint=null;
  merge();
  assert.equal(read()[1].yunxiao.details.sprint,null);
  assert.ok(!Object.hasOwn(read()[1].yunxiao.details,'sprintId'));
  input.readAt='2026-01-06T00:00:00Z';
  const unchanged=fs.readFileSync(board);
  child.sprint={id:'good',customFieldValues:[{fieldName:'迭代',name:'不应使用'}]};
  assert.match(merge(2),/unexpected fields/);
  child.sprint={id:'bad/id',name:'错误 ID'};
  assert.match(merge(2),/invalid Yunxiao ID/);
  child.sprint=null;
  child.details.sprintId='duplicate';
  assert.match(merge(2),/不能与已有迭代字段并填/);
  delete child.sprint;
  child.details.sprint=null;
  assert.match(merge(2),/不能同时提供迭代 ID/);
  assert.deepEqual(fs.readFileSync(board),unchanged);
});

test('exact sprint scope excludes same-name sprints across projects and preserves keyword search',async t=>{
  const {board}=setup(t);
  const task=(id,org,project,details,readAt='2026-01-01T00:00:00Z')=>({
    id,title:'样例 '+id,stage:'doing',mode:'yunxiao',
    yunxiao:{organizationId:org,projectId:project,workItemId:id,readAt,status:'处理中',details:{type:'需求',...details}}
  });
  const today=new Date(Date.now()-60000).toISOString();
  const tasks=[
    task('a','org','alpha',{sprint:'同名迭代',sprintId:'one'}),
    task('a-fresh','org','alpha',{sprint:'同名迭代',sprintId:'one'},today),
    task('other','org','alpha',{sprint:'同名迭代',sprintId:'two'}),
    task('b','org','beta',{sprint:'同名迭代',sprintId:'one'}),
    task('none','org','alpha',{sprint:null},today),
    task('partial','org','alpha',{sprint:'同名迭代'},today),
    task('missing','org','alpha',{},today),
    {id:'linked',title:'尚未读取',stage:'doing',mode:'yunxiao',yunxiao:{organizationId:'org',projectId:'alpha',workItemId:'linked'}},
    {id:'local',title:'同名迭代 本地任务',stage:'todo'}
  ];
  fs.writeFileSync(board,JSON.stringify({version:1,tasks}));
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:320,height:650},acceptDownloads:true});
  page.setDefaultTimeout(6000);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.goto(pathToFileURL(path.join(boardDir,'index.html')).href);
  await page.setInputFiles('#file',board);
  await page.click('#confirm');
  const ids=()=>page.locator('.card').evaluateAll(cards=>cards.map(c=>c.dataset.id).sort());
  await page.selectOption('#sprintFilter','org/alpha/one');
  assert.deepEqual(await ids(),['a','a-fresh']);
  assert.match(await page.innerText('#sprintScope'),/2 张已导入卡.*不代表云效全量.*1 张快照已满 24 小时/);
  assert.equal(await page.locator('[data-id="a"] .iterationAge').isVisible(),true);
  assert.equal(await page.locator('[data-id="a-fresh"] .iterationAge').isVisible(),false);
  await page.click('[data-id="a-fresh"]');
  assert.match(await page.innerText('dialog'),/迭代：同名迭代.*ID：one/);
  await page.click('#close');
  await page.selectOption('#sprintFilter','org/beta/one');
  assert.deepEqual(await ids(),['b']);
  await page.selectOption('#sprintFilter','org/alpha/two');
  assert.deepEqual(await ids(),['other']);
  await page.selectOption('#mode','local');
  assert.deepEqual(await ids(),['local']);
  assert.equal(await page.locator('#sprintFilter').isDisabled(),true);
  await page.selectOption('#mode','');
  await page.selectOption('#sprintFilter','unassigned');
  assert.deepEqual(await ids(),['none']);
  await page.selectOption('#sprintFilter','unknown');
  assert.deepEqual(await ids(),['linked','missing','partial']);
  await page.click('#reset');
  assert.equal((await ids()).length,tasks.length);
  await page.fill('#q','同名迭代');
  assert.deepEqual(await ids(),['a','a-fresh','b','local','other','partial']);
  const download=page.waitForEvent('download');
  await page.click('#export');
  const saved=JSON.parse(fs.readFileSync(await (await download).path()));
  assert.equal(saved.tasks.find(t=>t.id==='none').yunxiao.details.sprint,null);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320);
  assert.deepEqual(errors,[]);
});

test('linked start is idempotent; CLI review, target changes and delivery recovery use current evidence',t=>{
  const {merge,read,track,board,repo} = setup(t);
  merge();
  track('start');
  assert.equal(read()[1].stage,'doing');
  const bytes=fs.readFileSync(board);
  track('start');
  assert.deepEqual(fs.readFileSync(board),bytes);
  assert.equal(read()[1].history.length,1);
  track('update',['--stage','review','--next','等审核','--target','main','--commit','abc1234',
    '--ci','pass','--mr','open','--mr-url','https://example.invalid/pull/1']);
  assert.equal(read()[1].stage,'review');
  track('update',['--target','test']);
  for(const key of ['commit','ci','mr','url'])assert.ok(!(key in read()[1].repos[0]));
  track('update',['--stage','doing','--next','按反馈修改']);
  track('update',['--commit','fed4321','--ci','fail']);
  const receipt=['--stage','archived','--delivery-confirmed','--next','合成回执'];
  assert.match(track('update',receipt,2),/CI 失败/);
  track('update',['--commit','fed4321','--ci','pass','--blocked','等依赖']);
  assert.match(track('update',['--stage','preview','--trial-ready','--next','复核'],2),/阻塞/);
  track('update',['--blocked','','--stage','preview','--trial-ready','--next','样例可试']);
  track('update',receipt);
  assert.equal(read()[1].stage,'archived');
  track('update',['--stage','doing','--resume-delivery','--next','新授权续交付']);
  assert.deepEqual(Object.keys(read()[1].repos[0]).sort(),['branch','identity','name','workspace']);
  assert.match(track('status'),/开发任务/);
});

test('mobile fields, parent navigation, archived alerts and explicit archive receipt round-trip',async t=>{
  const {merge,read,board,child} = setup(t);
  child.alerts=['工时待核实'];
  merge();
  const tasks=read();
  tasks.push({id:'old',title:'既有异常归档',stage:'archived',blocked:'待处理'});
  tasks[0].repos=[{name:'web',ci:'fail'}];
  tasks[1].stage='archived';
  fs.writeFileSync(board,JSON.stringify({version:1,tasks}));
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:844},acceptDownloads:true});
  page.setDefaultTimeout(6000);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.goto(pathToFileURL(path.join(boardDir,'index.html')).href);
  await page.setInputFiles('#file',board);
  await page.click('#confirm');
  await page.click('#attention');
  assert.equal(await page.locator('.card').count(),3);
  await page.click('[data-id="SIM-child"]');
  assert.match(await page.innerText('dialog'),/4 小时/);
  assert.match(await page.innerText('dialog'),/工时待核实/);
  assert.equal(await page.locator('dialog a').count(),0);
  await page.click('[data-related="SIM-parent"]');
  assert.equal(await page.innerText('#heading'),'SIM-parent');
  await page.click('#edit');
  await page.selectOption('[name=stage]','archived');
  await page.fill('[name=next]','合成回执');
  await page.click('[form=editor]');
  assert.match(await page.innerText('#error'),/CI 失败/);
  await page.selectOption('[name=ci]','pass');
  page.once('dialog',dialog=>dialog.dismiss());
  await page.click('[form=editor]');
  assert.match(await page.innerText('#error'),/取消归档/);
  page.once('dialog',dialog=>dialog.accept());
  await page.click('[form=editor]');
  const saved=page.waitForEvent('download');
  await page.click('#export');
  const json=JSON.parse(fs.readFileSync(await (await saved).path()));
  assert.equal(json.tasks[0].stage,'archived');
  assert.deepEqual(json.tasks[1].yunxiao,tasks[1].yunxiao);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  assert.deepEqual(errors,[]);
});
