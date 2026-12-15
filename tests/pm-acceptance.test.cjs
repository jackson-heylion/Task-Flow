// Usage: TF_SKILL=/absolute/path/to/task-flow CHROMIUM_EXECUTABLE_PATH=/path/to/chromium QA_OUT=/tmp/evidence node --test tests/pm-acceptance.test.cjs
// Synthetic data only. Browser requests limited to loopback watcher, Git to throwaway local worktrees.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {spawn,spawnSync,execFileSync} = require('node:child_process');
const {test,after} = require('node:test');
const {pathToFileURL}=require('node:url');
const {once}=require('node:events');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {chromium}=require('playwright');

const skill=path.resolve(process.env.TF_SKILL||path.join(__dirname,'..','task-flow'));
const out=process.env.QA_OUT && path.resolve(process.env.QA_OUT);
const board=path.join(skill,'board');
const html=pathToFileURL(path.join(board,'index.html')).href;
const py=process.env.PYTHON||'python3';
const blank=(...tasks)=>({version:1,tasks});
const old={id:'DMS-1',title:'宿舍筛选保留楼栋',stage:'preview',next:'清空姓名后，只显示 A 楼',repos:[{name:'demo-room',branch:'task/DMS-1',target:'stg',commit:'abcdef1',ci:'pass',mr:'none'}]};
const cloud={id:'PM-2',title:'退宿记录筛选',stage:'doing',mode:'yunxiao',next:'按月份筛选',yunxiao:{organizationId:'demo-org',projectId:'demo-dms',workItemId:'demo-2',url:'https://devops.aliyun.com/projex/project/demo-dms/req/demo-2'}};
const sc=(p,fn)=>out?p.screenshot({path:path.join(out,fn+'.png'),fullPage:true}):Promise.resolve();
function hash(){const h=createHash('sha256');for(const f of ['SKILL.md','board/index.html','board/watch.py','board/history.py','board/store.py','board/track.py','board/yunxiao.py','scripts/route.py'])h.update(f).update(fs.readFileSync(path.join(skill,f)));return h.digest('hex')}
if(out)fs.mkdirSync(out,{recursive:true});
const before=hash();console.log('Skill',fs.readFileSync(path.join(skill,'SKILL.md'),'utf8').match(/version:.+/)?.[0],'entry hash',before);
let browser;
after(async()=>{await browser?.close();assert.equal(hash(),before,'Entry point changed during tests')});
function tmp(t) {
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tf-pm-demo-'));
 t.after(()=>{fs.rmSync(dir,{force:true,recursive:true})});
 return dir;
}
async function open(t,width=1366,url=html) {
 if(!browser){browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH});console.log('Chromium',browser.version());}
 const mobile=width<=500, context=await browser.newContext({viewport:{width,height:width===320?568:844},acceptDownloads:true,isMobile:mobile,hasTouch:mobile,locale:'zh-CN',serviceWorkers:'block'});
 const e=[];
 await context.route('**/*',r=>{
  const u=r.request().url();
  if(u===url||u.startsWith('blob:')||(url.startsWith('http://127.0.0.1:')&&u===url+'snapshot'))return r.continue();
  e.push('Unexpected request: '+u); return r.abort();
 });
 t.after(async()=>{await context.close();assert.deepEqual(e,[])});
 const p=await context.newPage();p.on('pageerror',err=>e.push(err.message));p.setDefaultTimeout(6500);
 await p.goto(url);return p;
}
async function upload(p,snapshot,confirm=true){
 await p.setInputFiles('#file',{name:'宿舍任务.json',mimeType:'application/json',buffer:Buffer.from(typeof snapshot==='string'?snapshot:JSON.stringify(snapshot))});
 await p.waitForSelector('#dialog[open]');
 if(confirm)await p.click('#confirm');
}
async function download(p,button='#export'){
 const [d]=await Promise.all([p.waitForEvent('download'),p.click(button)]);
 return JSON.parse(fs.readFileSync(await d.path(),'utf8'));
}
async function put(p,values){for(const [k,v] of Object.entries(values))await p.fill('[name='+k+']',v)}
async function edit(p,id){await p.click('[data-id="'+id+'"]');await p.click('#edit')}
async function fit(p){for(const s of ['html','#dialog'])if(await p.isVisible(s))assert.ok(await p.locator(s).evaluate(el=>el.scrollWidth<=el.clientWidth),s+' 内容超出手机宽度')}
const save='[type=submit]';

test('B01 首次打开 → 建本地任务 → 关闭再开 → 拖动待验收，只保留真实录入',async t=>{
 const p=await open(t);assert.match(await p.innerText('#source'),/示例/);
 await p.click('#new');await put(p,{id:'DMS-1',title:old.title,next:old.next});await p.selectOption('[name=role]','product');
 await p.click(save);assert.equal(await p.locator('.card').count(),1);
 await p.dragAndDrop('.card','[data-stage=preview]');await p.reload();
 assert.equal(await p.locator('[data-stage=preview] .card').count(),1);
 const data=await download(p);assert.equal(data.tasks.length,1);assert.equal(data.tasks[0].next,old.next);
 await sc(p,'B01-local');
});
test('B02 保留旧任务，绑定已有云效工单，不把关联说成最新状态，不重复建卡',async t=>{
 const p=await open(t,390);await upload(p,blank(old));
 await p.selectOption('#mode','yunxiao');await p.tap('#new');assert.equal(await p.inputValue('[name=mode]'),'yunxiao');
 const {url,...ids}=cloud.yunxiao;
 await put(p,{id:cloud.id,title:cloud.title,...ids,ticketUrl:url});await fit(p);await p.tap(save);
 await p.tap('[data-id="PM-2"]');assert.match(await p.innerText('#dialog'),/仅关联/);await fit(p);await sc(p,'B02-link');await p.tap('#close');
 await p.tap('#new');await p.selectOption('[name=mode]','yunxiao');await put(p,{id:'另一个编号',title:'同一个工单',...ids,ticketUrl:url});await p.tap(save);
 assert.match(await p.innerText('#error'),/重复|已经关联/);p.once('dialog',d=>d.accept());await p.tap('#cancel');
 const j=await download(p);assert.equal(j.tasks.length,2);assert.deepEqual(j.tasks.find(task=>task.id===old.id),old);
});
test('B03 筛选时导出全部，换设备导入，撤销或错误文件均不覆盖现有记录',async t=>{
 const p=await open(t);const both=blank(old,cloud);await upload(p,both);await p.selectOption('#mode','local');
 assert.equal(await p.locator('.card').count(),1);assert.deepEqual(await download(p),both);
 const q=await open(t,320);await upload(q,both);await upload(q,blank(),false);
 assert.deepEqual(await download(q,'#backup'),both);await q.tap('#cancel');
 for(const bad of ['{',blank(old,old),blank({...cloud,yunxiao:{...cloud.yunxiao,url:'https://example.invalid/bad'}})]) {
  await upload(q,bad,false);assert.equal(await q.innerText('#heading'),'未导入');await q.tap('#close');
 }
 await q.reload();assert.deepEqual(await download(q),both);
});
test('B04 320/390 手机切本地和云效、按阶段筛选、看详情和编辑、单指改阶段，无横向溢出',async t=>{
 for(const w of [320,390]){
  const p=await open(t,w);await upload(p,blank(old,cloud));await fit(p);await p.selectOption('#mode','yunxiao');
  assert.equal(await p.getAttribute('.card','data-id'),cloud.id);await p.selectOption('#mode','local');await p.selectOption('#mobileStage','preview');await fit(p);
  assert.equal(await p.getAttribute('.card','data-id'),old.id);await p.tap('.card');await fit(p);await p.tap('#edit');await fit(p);
  await p.selectOption('[name=stage]','doing');await p.tap(save);await p.selectOption('#mobileStage','doing');await fit(p);await sc(p,'B04-mobile-'+w);assert.equal(await p.locator('[data-id="DMS-1"]').count(),1);
 }
});
test('B05 跨仓有一处未通过，产品在「需跟进」能找到，不能被别仓的通过掩盖',async t=>{
 const p=await open(t);const both={...old,stage:'review',repos:[{...old.repos[0],mr:'open'},{name:'demo-ui',ci:'fail',mr:'open'}]};
 await upload(p,blank(both,{...cloud,stage:'archived',blocked:'已归档'}));await p.click('#attention');
 assert.equal(await p.locator('.card').count(),2);assert.match(await p.innerText('[data-id="DMS-1"]'),/失败/);
 assert.equal(await p.locator('[data-id="PM-2"]').count(),1);
 await p.selectOption('#repo','demo-ui');await p.fill('#q','task/DMS-1');await p.click('.card');
 assert.match(await p.innerText('#dialog'),/demo-room/);assert.match(await p.innerText('#dialog'),/demo-ui/);
});
test('B06 已保存的提测卡转为生产审核，保留任务分支，旧检查与审核不复用',async t=>{
 const p=await open(t);await upload(p,blank(old));await edit(p,old.id);await put(p,{target:'master'});
 for(const [k,v] of Object.entries({branch:'task/DMS-1',ci:'unknown',mr:'unknown',commit:'',url:''}))assert.equal(await p.inputValue('[name='+k+']'),v);
 await p.selectOption('[name=stage]','review');await p.click(save);await p.click('#attention');assert.equal(await p.locator('.card').count(),1);
});
test('B07 新增仓库还没保存就把测试改为生产，也须清空旧检查和旧审核',async t=>{
 const p=await open(t);await p.click('#new');await put(p,{id:'DMS-7',title:'入住时间筛选'});await p.click('#addRepo');
 await put(p,{name:'demo-room',branch:'task/DMS-7',target:'stg',commit:'ab12345'});
 await p.selectOption('[name=ci]','pass');await p.selectOption('[name=mr]','merged');await put(p,{url:'https://example.invalid/demo/test',target:'master'});
 const result={};for(const k of ['target','commit','mr','url','ci'])result[k]=await p.inputValue('[name='+k+']');
 await p.locator('[name=target]').scrollIntoViewIfNeeded();await sc(p,'B07-change-target');assert.deepEqual(result,{target:'master',commit:'',mr:'unknown',url:'',ci:'unknown'});
});
test('B08 从云效列表编辑下一步，任务仍匹配时保留来源与搜索，不跳回本地混排',async t=>{
 const p=await open(t,390);await upload(p,blank(old,cloud));await p.selectOption('#mode','yunxiao');await p.fill('#q','筛选');
 await edit(p,cloud.id);await put(p,{next:'请产品验收 A 楼'});await p.tap(save);await sc(p,'B08-filter');
 const actual={source:await p.inputValue('#mode'),query:await p.inputValue('#q'),count:await p.locator('.card').count()};
 assert.deepEqual(actual,{source:'yunxiao',query:'筛选',count:1});
});
test('B09 在两个页面同时编辑时，后保存的旧页面不能覆盖前一页的修改',async t=>{
 const p=await open(t);await upload(p,blank(old));const q=await p.context().newPage();q.setDefaultTimeout(5000);await q.goto(html);
 await edit(q,old.id);await put(q,{next:'旧窗口'});await edit(p,old.id);await put(p,{next:'新进展'});await p.click(save);await q.click(save);
 assert.match(await q.innerText('#error'),/另一窗口|看板已变化/);assert.equal((await download(p)).tasks[0].next,'新进展');
});

// Read-only decision helper. Caller supplies a hypothetical role and gate, not a credential.
function decision(changes, entry=skill){
 const flags={production:'master',test:'stg','task-branch':'task/DMS-1',target:'stg',intent:'merge',role:'product',gate:'direct',...changes};
 const args=Object.entries(flags).flatMap(([k,v])=>v===undefined?[]:v===true?['--'+k]:['--'+k,v]);
 const r=spawnSync(py,['-B',path.join(entry,'scripts/route.py'),...args],{encoding:'utf8'});
 if(r.error)throw r.error;
 assert.ok(r.status===0||r.status===1,r.stderr);const code=r.stdout.split(' ')[0];assert.equal(r.status,code==='HOLD'?1:0);return code;
}
for(const [id,desc,changes,result] of [
 ['R01','产品只提测，规则允许直接合并',{},'TEST_DIRECT'],
 ['R02','修复提测也能直接合并',{'task-branch':'fix/DMS-1'},'TEST_DIRECT'],
 ['R03','测试权限不明，先停',{gate:'unknown'},'HOLD'],
 ['R04','产品要求直接进生产仍需研发审核',{target:'master'},'REVIEW'],
 ['R05','主开发身份无法核实，只能待审核',{target:'master',role:'unknown'},'REVIEW'],
 ['R06','主开发已确认但直接合并权限不明，不能直合',{target:'master',role:'lead',gate:'unknown'},'REVIEW'],
 ['R07','已授权的主开发在规则允许时可直合生产',{target:'master',role:'lead'},'PROD_DIRECT'],
 ['R08','只要求提审即使主开发也不能代合',{target:'master',role:'lead',intent:'review'},'REVIEW'],
 ['R09','测试必须走合并申请，不能硬推',{gate:'mr'},'MR'],
 ['R10','没设测试分支不能改投生产',{test:undefined,'no-test':true},'HOLD'],
 ['R11','生产和测试同名必须停',{production:'stg'},'HOLD'],
 ['R12','目标大小写不同也不能猜',{target:'STG'},'HOLD'],
 ['R13','不能把整个测试分支交付到生产',{'task-branch':'stg',target:'master',role:'lead'},'HOLD'],
 ['R14','检查没过，即使主开发也不能合',{target:'master',role:'lead',gate:'blocked'},'HOLD'],
 ['R15','跨仓另一个项目有自己的测试目标与强制审核',{production:'main',test:'qa',target:'qa',gate:'review'},'REVIEW']
])test(id+' '+desc,()=>assert.equal(decision(changes),result));

/* Real Git commands exercise the written procedure, not an automated Git feature of the Skill.
   Repositories, identities, remotes, tasks, and changes exist only for the duration of each test. */
function git(cwd,...args){
 const env={PATH:process.env.PATH,HOME:cwd,LANG:'C',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:os.devNull,GIT_ALLOW_PROTOCOL:'file',GIT_TERMINAL_PROMPT:'0',GIT_AUTHOR_NAME:'PM fixture',GIT_AUTHOR_EMAIL:'pm@example.invalid',GIT_COMMITTER_NAME:'PM fixture',GIT_COMMITTER_EMAIL:'pm@example.invalid'};
 return execFileSync('git',['-c','core.hooksPath='+os.devNull,...args],{cwd,env,encoding:'utf8',stdio:'pipe'}).trim();
}
function setup(t){
 const d=tmp(t),r=path.join(d,'demo-room'),other=path.join(d,'other'),remote=path.join(d,'bare.git'),work=path.join(d,'clean');
 git(d,'init','--bare','-b','master',remote);git(d,'clone',remote,r);
 const install=path.join('.agents','skills','task-flow');
 fs.mkdirSync(path.join(r,install),{recursive:true});
 // Only copy the tracked skill artifacts needed for these drills.
 for (const rel of ['SKILL.md','scripts/route.py','board/index.html','board/watch.py','board/history.py','board/store.py','board/track.py','board/yunxiao.py','board/README.md']){
  const dest=path.join(r,install,rel);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(path.join(skill,rel),dest);
 }
 fs.writeFileSync(path.join(r,'status.txt'),'installed');git(r,'add','--','.agents','status.txt');git(r,'commit','-m','Install test fixture');git(r,'push','origin','master');
 git(d,'clone',remote,other);const installed=git(other,'rev-parse','HEAD');
 function add(repo,file,content){fs.writeFileSync(path.join(repo,file),content);git(repo,'add','--',file);git(repo,'commit','-m',content);return git(repo,'rev-parse','HEAD')}
 add(other,'notice.txt','new agreed baseline');git(other,'push','origin','master');const latest=git(other,'rev-parse','HEAD');
 git(other,'switch','-c','stg');add(other,'unrelated.txt','other test only');git(other,'push','origin','stg');
 return {d,r,remote,work,other,install,installed,latest,add};
}
test('G01 在别的任务里有未保存改动，新需求从已安装工具的最新远端主线单开，原现场不动', t=>{
 const {r,work,latest,installed,install}=setup(t);
 git(r,'switch','-c','task/old');assert.equal(git(r,'rev-parse','master'),installed);
 fs.writeFileSync(path.join(r,'status.txt'),'pending');git(r,'add','status.txt');fs.appendFileSync(path.join(r,'status.txt'),' unstaged');
 fs.writeFileSync(path.join(r,'draft.txt'),'untracked');const oldState=()=>['status --porcelain','diff --cached','diff','branch --show-current'].map(cmd=>git(r,...cmd.split(' '))).concat(fs.readFileSync(path.join(r,'draft.txt'),'utf8'));
 const snap=oldState();git(r,'fetch','origin');git(r,'worktree','add','--no-track','-b','task/DMS-1',work,'origin/master');
 assert.equal(git(work,'rev-parse','HEAD'),latest);assert.deepEqual(oldState(),snap);assert.equal(git(work,'status','--porcelain'),'');
 assert.equal(git(work,'merge-base',installed,latest),installed);assert.equal(fs.existsSync(path.join(work,'unrelated.txt')),false);
 assert.ok(fs.existsSync(path.join(work,install,'SKILL.md')));
});
test('G02 同名任务或缺交接摘要：列出本地、远端、其他工作区的不同证据，无变更', t=>{
 const {r,work,other,add}=setup(t);git(r,'worktree','add','-b','task/DMS-1',work,'master');add(work,'local.txt','room transfer');
 git(other,'switch','-c','task/DMS-1','master');add(other,'remote.txt','building filter');git(other,'push','origin','task/DMS-1');git(r,'fetch','origin');
 const before=git(r,'show-ref');assert.equal(git(r,'rev-list','--left-right','--count','task/DMS-1...origin/task/DMS-1'),'1\t2');
 assert.match(git(r,'worktree','list','--porcelain'),/refs\/heads\/task\/DMS-1/);assert.equal(git(r,'log','-1','--format=%s','task/DMS-1'),'room transfer');
 assert.equal(git(r,'log','-1','--format=%s','origin/task/DMS-1'),'building filter');assert.equal(git(r,'show-ref'),before);
});
test('G03 原任务提测后继续修，产品请求进入生产只能提审；演练仓生产未改变', t=>{
 const {r,work,remote,latest,install,add}=setup(t);git(r,'fetch','origin');git(r,'worktree','add','--no-track','-b','task/DMS-1',work,'origin/master');
 const start=add(work,'filter.txt','keep building');const entry=path.join(work,install);assert.equal(decision({},entry),'TEST_DIRECT');
 git(work,'push','origin','task/DMS-1');git(r,'switch','-c','stg','--track','origin/stg');git(r,'merge','--no-ff','task/DMS-1','-m','test only');git(r,'push','origin','stg');
 assert.equal(git(remote,'merge-base','stg',start),start);assert.equal(git(remote,'rev-parse','task/DMS-1'),start);
 const next=add(work,'filter.txt','clear only person');assert.equal(git(work,'rev-parse','HEAD^'),start);assert.notEqual(start,next);assert.ok(!fs.existsSync(path.join(work,'unrelated.txt')));
 assert.equal(decision({target:'master'},entry),'REVIEW');assert.equal(git(remote,'rev-parse','master'),latest);
 assert.equal(git(work,'diff','--name-only','origin/master...HEAD'),'filter.txt');
});
test('G04 指定开发基线不等于提测目标，按项目约定从 develop 而非 stg 建任务', t=>{
 const {r,other,work,add}=setup(t);git(other,'switch','-c','develop','master');const base=add(other,'dev.txt','development precondition');git(other,'push','origin','develop');git(r,'fetch','origin');
 git(r,'worktree','add','--no-track','-b','task/DMS-1',work,'origin/develop');assert.equal(git(work,'rev-parse','HEAD'),base);assert.equal(fs.existsSync(path.join(work,'unrelated.txt')),false);
 assert.equal(decision({target:'stg'}),'TEST_DIRECT');assert.equal(decision({target:'develop'}),'HOLD');
});

function project(t) {
 const dir=tmp(t),snap=path.join(dir,'board.json'),feed=path.join(dir,'read.json');
 const {organizationId,projectId,workItemId,url}=cloud.yunxiao;
 const item={id:workItemId,space:{id:projectId},serialNumber:'DMS-42',subject:'退宿时间筛选',status:{name:'处理中'},url};
 const input={organizationId,projectId,readAt:'2026-03-01T10:00:00Z',items:[item]};
 const initial=blank(old,{...cloud,stage:'preview',repos:[{name:'demo-room',ci:'running'}]});
 fs.writeFileSync(snap,JSON.stringify(initial));
 const run=(payload,write=false)=>{
  const projection=JSON.stringify(payload);fs.writeFileSync(feed,projection);
  const r=spawnSync(py,['-B',path.join(board,'yunxiao.py'),snap,feed,...(write?['--write']:[])],{encoding:'utf8'});
  if(r.error)throw r.error;assert.equal(fs.readFileSync(feed,'utf8'),projection,'read projection changed');
  return r;
 };
 const read=()=>JSON.parse(fs.readFileSync(snap,'utf8'));
 return {snap,run,read,item,input,initial};
}
test('Y01 云效样例预检不写，明确本地导入后只刷新工单标题和状态，本人验收备注不丢',t=>{
 const {run,read,input,initial}=project(t);
 assert.equal(run(input).status,0);assert.deepEqual(read(),initial);assert.equal(run(input,true).status,0);
 const result=read();assert.deepEqual(result.tasks[0],old);const entry=result.tasks[1];
 for(const k of ['id','stage','next','repos'])assert.deepEqual(entry[k],initial.tasks[1][k]);
 assert.equal(entry.title,input.items[0].subject);assert.equal(entry.yunxiao.status,'处理中');assert.equal(entry.yunxiao.readAt,input.readAt);
 assert.equal(run(input,true).status,0);assert.deepEqual(read(),result);
});
test('Y02 旧快照、同号冲突、重复工单、项目错配或一批里有错时都不得部分覆盖',t=>{
 const {run,read,input,item}=project(t);assert.equal(run(input,true).status,0);const ok=read();
 for(const bad of [{...input,readAt:'2026-01-01T00:00:00Z'},{...input,items:[{...item,subject:'同一时间不同内容'}]},
  {...input,items:[{...item,id:'new',serialNumber:'dms-1'}]},{...input,items:[item,item]},
  {...input,projectId:'different'},{...input,items:[{...item,id:'fresh',serialNumber:'DMS-99'},{...item,space:{id:'other'}}]}]) {
  const r=run(bad,true);assert.notEqual(r.status,0);assert.deepEqual(read(),ok);
 }
});
test('Y03 两个项目显示编号相同但身份不同，指定另一个本地名称后两张独立卡同时保留',t=>{
 const {run,read,input,item}=project(t);assert.equal(run(input,true).status,0);
 const another={...input,projectId:'demo-dms-b',items:[{...item,space:{id:'demo-dms-b'},deliveryId:'PM-3',url:item.url.replace('demo-dms/','demo-dms-b/')}]};
 assert.equal(run(another,true).status,0);const j=read();assert.deepEqual(j.tasks.map(x=>x.id),['DMS-1','PM-2','PM-3']);
 assert.equal(j.tasks[1].yunxiao.serialNumber,j.tasks[2].yunxiao.serialNumber);assert.notEqual(j.tasks[1].yunxiao.projectId,j.tasks[2].yunxiao.projectId);
});
test('Y04 本机只读看板自动刷新工单快照，文件出错保留旧详情并提醒，恢复后重新显示',async t=>{
 const {run,snap,input,item}=project(t);assert.equal(run(input,true).status,0);
 const child=spawn(py,['-B',path.join(board,'watch.py'),snap],{stdio:['ignore','pipe','pipe']});
 t.after(()=>child.kill());
 const first=await once(child.stdout,'data',{signal:AbortSignal.timeout(7000)});const url=String(first[0]).trim();
 assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/$/);
 const p=await open(t,390,url);await p.waitForSelector('.card');await p.selectOption('#mode','yunxiao');await p.tap('.card');
 assert.equal(await p.isVisible('#edit'),false);assert.equal(await p.isVisible('#new'),false);assert.match(await p.innerText('#dialog'),/处理中/);
 const saved=fs.readFileSync(snap);fs.writeFileSync(snap,'{');await p.waitForSelector('#detailWarning:not([hidden])');
 assert.match(await p.innerText('#dialog'),/处理中/);await sc(p,'Y04-stale');fs.writeFileSync(snap,saved);
 assert.equal(run({...input,readAt:'2026-03-01T11:00:00Z',items:[{...item,status:{name:'待复验'}}]},true).status,0);
 await p.locator('#dialog').getByText(/待复验/).waitFor();assert.match(await p.innerText('#dialog'),/待验收/);
 assert.equal(await p.isVisible('#detailWarning'),false);await fit(p);await sc(p,'Y04-refresh');
});
