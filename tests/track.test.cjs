// Exercises the packaged local tracker; temporary Git repositories and boards only.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync, spawnSync} = require('node:child_process');

const tracker = path.join(__dirname, '..', 'task-flow', 'board', 'track.py');
const py = process.env.PYTHON || 'python3';
function setup(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-track-'));
  t.after(() => fs.rmSync(home, {recursive:true, force:true}));
  const repo = path.join(home, 'example-repo');
  fs.mkdirSync(repo);
  const env = {...process.env, HOME:home, USERPROFILE:home};
  delete env.TASK_FLOW_BOARD;
  for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k];
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], {env, stdio:'pipe'});
  git('init', '-b', 'feat/demo-42');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-m', 'Synthetic');
  const board = path.join(home, 'example.json');
  const def = path.join(home, '.task-flow', 'board.json');
  const run = (action,...args) => spawnSync(py, ['-B',tracker,action,'--board',board,...args],{encoding:'utf8',env});
  const runDefault = (action, args, extra={}) => spawnSync(py, ['-B',tracker,action,...args],{encoding:'utf8',env:{...env,...extra}});
  const write = data => fs.writeFileSync(board,JSON.stringify(data));
  const card = () => JSON.parse(fs.readFileSync(board,'utf8')).tasks[0];
  const args = ['--id','DEMO-42','--repo',repo,'--repo-name','demo-web'];
  const start = () => run('start',...args,'--title','示例任务');
  return {home,repo,env,git,board,def,run,runDefault,write,card,args,start};
}

test('first use returns not registered then records the real branch exactly once', t => {
  const {board,run,start,card,args,def} = setup(t);
  const before=run('status','--id','DEMO-42');
  assert.equal(before.status,1);
  assert.match(before.stdout,/未登记/);
  assert.ok(!fs.existsSync(board));
  assert.equal(start().status,0);
  assert.deepEqual(card().repos.map(({identity,workspace,...r})=>r),[{name:'demo-web',branch:'feat/demo-42'}]);
  assert.match(card().repos[0].identity,/^[0-9a-f]{64}$/);
  assert.doesNotMatch(fs.readFileSync(board,'utf8'),/flow-track-/);
  assert.equal(card().stage,'doing');
  const saved=fs.readFileSync(board);
  const again=run('start',...args,'--title','示例任务');
  assert.match(again.stdout,/无变化/);
  assert.deepEqual(fs.readFileSync(board),saved);
  assert.ok(!fs.existsSync(def));
  assert.equal(run('status','--id','demo-42').status,0);
  if(process.platform!=='win32')assert.equal(fs.statSync(board).mode&0o777,0o600);
});

test('requires intentional stage changes; keeps existing evidence and no inferred checks', t => {
  const {board,start,run,card,write,args} = setup(t);
  assert.equal(start().status,0);
  const row=card();
  row.repos[0]={...row.repos[0],target:'stg',ci:'pass',mr:'none',commit:'12ab34cd'};
  write({version:1,tasks:[row,{id:'unrelated',title:'不动',stage:'review'}]});
  assert.equal(run('update','--id','demo-42','--next','后端集成已跑，继续测页面').status,0);
  const saved=fs.readFileSync(board);
  assert.equal(card().stage,'doing');
  assert.equal(run('update','--id','demo-42','--stage','preview','--next','准备试').status,2);
  assert.deepEqual(fs.readFileSync(board),saved);
  assert.equal(run('update','--id','demo-42','--stage','preview','--trial-ready','--next','产品可在本机入口复测').status,2);
  assert.equal(run('update',...args,'--stage','preview','--trial-ready','--next','产品可在本机入口复测').status,0);
  assert.match(run('status','--id','demo-42').stdout,/产品可在本机入口复测/);
  assert.equal(card().stage,'preview');
  assert.deepEqual(card().repos,row.repos);
  assert.equal(start().status,0);
  assert.equal(card().stage,'preview');
  assert.equal(run('update','--id','demo-42','--blocked','等复核').status,0);
  assert.equal(card().blocked,'等复核');
  assert.equal(run('update','--id','demo-42','--blocked','').status,0);
  assert.ok(!('blocked' in card()));
  assert.equal(run('update','--id','demo-42','--stage','archived','--trial-ready','--next','不能归档').status,2);
  assert.equal(run('update','--id','demo-42','--stage','doing','--next','收到用户反馈').status,2);
  assert.equal(run('update',...args,'--stage','doing','--next','收到用户反馈').status,0);
  assert.deepEqual(card().repos,[{name:'demo-web',branch:'feat/demo-42',target:'stg',identity:row.repos[0].identity,workspace:row.repos[0].workspace}]);
  assert.equal(run('update','--id','demo-42','--stage','archived','--delivery-confirmed','--next','已交付本地可用代码，不上线').status,0);
  assert.equal(card().stage,'archived');
  assert.equal(run('update',...args,'--stage','doing','--next','不重开归档').status,2);
  assert.deepEqual(JSON.parse(fs.readFileSync(board,'utf8')).tasks[1],{id:'unrelated',title:'不动',stage:'review'});
});

test('fails safely on a branch mismatch, duplicate ids, example data, and held writer lock', t => {
  const {board,git,start,run,write} = setup(t);
  assert.equal(start().status,0);
  const saved=fs.readFileSync(board);
  git('switch','-c','feat/unrelated');
  assert.match(start().stderr,/已登记分支不同/);
  assert.deepEqual(fs.readFileSync(board),saved);
  fs.mkdirSync(path.join(path.dirname(board),'.example.json.task-flow.lock'));
  assert.match(run('update','--id','DEMO-42','--next','blocked').stderr,/locked/);
  assert.deepEqual(fs.readFileSync(board),saved);
  fs.rmdirSync(path.join(path.dirname(board),'.example.json.task-flow.lock'));
  const src=JSON.parse(saved);
  write({version:1,tasks:[src.tasks[0],{...src.tasks[0],id:'demo-42'}]});
  assert.match(start().stderr,/编号重复/);
  write({version:1,sample:true,tasks:[]});
  assert.match(start().stderr,/示例/);
});

test('defaults to a private board, honors a selected file and never writes into Git', t => {
  const {home,repo,args,def,runDefault,board} = setup(t);
  assert.equal(runDefault('start',[...args,'--title','示例任务']).status,0);
  assert.ok(fs.existsSync(def));
  if(process.platform!=='win32') assert.equal(fs.statSync(path.dirname(def)).mode&0o777,0o700);
  assert.equal(runDefault('start',[...args,'--title','不同看板中的独立任务'],{TASK_FLOW_BOARD:board}).status,0);
  assert.ok(fs.existsSync(board));
  const inRepo=path.join(repo,'forbidden.json');
  assert.match(runDefault('start',[...args,'--title','示例','--board',inRepo]).stderr,/仓库外/);
  if(process.platform!=='win32'){
    const fake=path.join(home,'symlink.json');
    fs.symlinkSync(board,fake);
    assert.match(runDefault('start',[...args,'--title','示例','--board',fake]).stderr,/非链接/);
  }
});

test('cloud identity stays distinct; linked card can be updated without changing cloud snapshot', t => {
  const {run,write,card,args} = setup(t);
  const link={
    organizationId:'demo-org', projectId:'demo-project', workItemId:'demo-item',
    url:'https://devops.aliyun.com/projex/demo-project/req/demo-item',
    status:'进入开发', readAt:'2026-01-01T01:02:03Z',
  };
  write({version:1,tasks:[{id:'DEMO-42',title:'已关联示例',mode:'yunxiao',yunxiao:link,stage:'todo'}]});
  assert.equal(run('update','--id','DEMO-42','--next','不应被写入').status,2);
  assert.equal(run('update','--id','DEMO-42','--yunxiao','demo-org/wrong/demo-item','--next','不应被写入').status,2);
  assert.equal(run('update','--id','DEMO-42','--yunxiao','demo-org/demo-project/demo-item','--stage','doing','--next','从真实记录接手').status,2);
  assert.equal(run('update',...args,'--yunxiao','demo-org/demo-project/demo-item','--stage','doing','--next','从真实记录接手').status,0);
  assert.equal(card().stage,'doing');
  assert.deepEqual(card().yunxiao,link);
  assert.equal(card().title,'已关联示例');
});


test('extra repositories need explicit intent; rework clears only the selected evidence', t => {
  const {repo,args,run,card,start,write} = setup(t);
  assert.equal(start().status,0);
  assert.match(run('start','--id','DEMO-42','--repo',repo,'--repo-name','shared-lib').stderr,/--add-repo/);
  assert.equal(card().repos.length,1);
  assert.equal(run('start','--id','DEMO-42','--repo',repo,'--repo-name','shared-lib','--add-repo').status,0);
  assert.equal(card().repos.length,2);
  const first={...card().repos[0],target:'stg',ci:'pass',mr:'merged',commit:'1234567'};
  const second={...card().repos[1],target:'stg',ci:'pass',mr:'none',commit:'7654321'};
  write({version:1,tasks:[{...card(),stage:'preview',repos:[first,second]}]});
  assert.equal(run('update',...args,'--stage','doing','--next','退回修改第一个仓库').status,0);
  assert.deepEqual(card().repos,[{name:'demo-web',branch:'feat/demo-42',target:'stg',identity:first.identity,workspace:first.workspace},second]);
  assert.equal(run('update','--id','DEMO-42','--repo',repo,'--repo-name','shared-lib','--stage','doing','--next','第二个仓库也需复测').status,0);
  assert.deepEqual(card().repos[1],{name:'shared-lib',branch:'feat/demo-42',target:'stg',identity:second.identity,workspace:second.workspace});
});

test('unknown private nested fields cannot be retained by a write', t => {
  const {run,write,board,start,card} = setup(t);
  assert.equal(start().status,0);
  const t1=card();
  t1.repos[0].unknownPrivate='not a schema field';
  write({version:1,tasks:[t1]});
  const before=fs.readFileSync(board);
  assert.equal(run('update','--id','DEMO-42','--next','要被拒绝').status,2);
  assert.deepEqual(fs.readFileSync(board),before);
});

test('writes attributable history, without copying private notes or duplicating retries', t => {
  const {start,run,card,board,args} = setup(t);
  assert.equal(start().status,0);
  assert.equal(start().status,0);
  assert.deepEqual(card().history.map(x=>[x.kind,x.source]),[['start','tracker']]);
  assert.equal(run('update','--id','demo-42','--next','复测步骤不会进日志','--blocked','私下讨论不转述').status,0);
  assert.equal(run('update','--id','demo-42','--blocked','私下讨论不转述').status,0);
  assert.equal(run('update','--id','demo-42','--blocked','').status,0);
  const manual=['record','--id','demo-42','--kind','check','--summary','复测已通过','--evidence','合成数据'];
  assert.equal(run(...manual).status,0);
  const before=fs.readFileSync(board);
  assert.match(run(...manual).stdout,/无变化/);
  assert.deepEqual(fs.readFileSync(board),before);
  assert.equal(run('update',...args,'--stage','preview','--trial-ready','--next','现在可试').status,0);
  const log=card().history;
  assert.deepEqual(log.map(x=>[x.kind,x.source]),[['start','tracker'],['block','tracker'],['clear','tracker'],['check','manual'],['stage','tracker']]);
  assert.ok(log.every(e=>/^\d\d\d\d-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(e.at)));
  assert.deepEqual(log.slice(-1).map(({from,to})=>[from,to]),[['doing','preview']]);
  assert.doesNotMatch(JSON.stringify(log),/私下讨论|复测步骤|feat\/demo/);
});

test('supplied log text rejects private-looking detail without changing the board', t => {
  const {start,run,board} = setup(t);
  assert.equal(start().status,0);
  const before=fs.readFileSync(board);
  for(const evidence of ['路径 /Users/example/memo','请看 https://example.invalid/memo','token=hidden',
    '录屏 C:\\Users\\demo', 'Bearer abcdefghi','name@example.invalid','把sk-0123456789贴出','读取：/资料/测试']){
    const r=run('record','--id','demo-42','--kind','note','--summary','人为记录','--evidence',evidence);
    assert.equal(r.status,2,evidence);
    assert.match(r.stderr,/先脱敏/);
    assert.doesNotMatch(r.stderr,/hidden|abcdefghi/);
    assert.deepEqual(fs.readFileSync(board),before);
  }
});

test('caps per-card history and warns on rollover; old JSON without a history still works', t => {
  const {run,write,card} = setup(t);
  const legacy={id:'demo-42',title:'示例',stage:'doing'};
  write({version:1,tasks:[legacy]});
  assert.equal(run('status','--id','demo-42').status,0);
  assert.equal(run('record','--id','demo-42','--kind','note','--summary','从旧版接续').status,0);
  assert.equal(card().history.length,1);
  const history=Array.from({length:100},(_,i)=>({at:'2026-01-01T12:00:00Z',kind:'note',source:'manual',summary:'旧事项 '+i}));
  write({version:1,tasks:[{...legacy,history}]});
  const r=run('record','--id','demo-42','--kind','decision','--summary','新选择');
  assert.equal(r.status,0);
  assert.match(r.stdout,/最近 100 条.*请定期导出/);
  assert.equal(card().history.length,100);
  assert.equal(card().history[0].summary,'旧事项 1');
  assert.equal(card().history[99].summary,'新选择');
});

test('log import guards time ordering, invalid transition and hidden line breaks', t => {
  const {run,write,board} = setup(t);
  const base={at:'2026-01-01T12:00:00Z',kind:'note',source:'manual',summary:'已复核'};
  const legacy={id:'demo-42',title:'示例',stage:'doing'};
  for (const history of [[base,{...base,at:'2025-01-01T12:00:00Z'}],
    [{...base,kind:'stage',from:'doing',to:'doing'}],
    [{...base,kind:'stage',from:'doing'}],[{...base,summary:'假单行\u2028继续'}]]) {
    write({version:1,tasks:[{...legacy,history}]});
    const before=fs.readFileSync(board);
    assert.equal(run('record','--id','demo-42','--kind','note','--summary','不应写入').status,2);
    assert.deepEqual(fs.readFileSync(board),before);
  }
});

test('refreshing a verified cloud snapshot preserves the local flow history', t => {
  const {env,home,board,write,card} = setup(t);
  const y={organizationId:'demo-org',projectId:'demo-project',workItemId:'demo-item',
    url:'https://devops.aliyun.com/projex/project/demo-project/req/demo-item',
    serialNumber:'DEMO-42',status:'原状态',readAt:'2026-01-01T00:00:00Z'};
  const history=[{at:'2026-01-01T01:00:00Z',kind:'check',source:'manual',summary:'旧本地测试',evidence:'合成数据'}];
  write({version:1,tasks:[{id:'DEMO-42',title:'原名称',stage:'doing',mode:'yunxiao',yunxiao:y,history}]});
  const feed=path.join(home,'feed.json');
  fs.writeFileSync(feed,JSON.stringify({organizationId:y.organizationId,projectId:y.projectId,readAt:'2026-01-01T02:00:00Z',
    items:[{id:y.workItemId,subject:'新名称',serialNumber:y.serialNumber,space:{id:y.projectId},status:{name:'新状态'},url:y.url}]}));
  const r=spawnSync(py,['-B',path.join(path.dirname(tracker),'yunxiao.py'),board,feed,'--write'],{encoding:'utf8',env});
  assert.equal(r.status,0,r.stderr);
  assert.equal(card().title,'新名称');
  assert.equal(card().yunxiao.status,'新状态');
  assert.equal(card().stage,'doing');
  assert.deepEqual(card().history,history);
});


test('repo binding distinguishes the exact original worktree from same-branch copies', t => {
  const {env,home,git,board,run,card,start} = setup(t);
  assert.equal(start().status,0);
  const original=fs.readFileSync(board);
  const identity=card().repos[0].identity;
  const wrong=path.join(home,'different-repo');
  const linked=path.join(home,'linked-worktree');
  fs.mkdirSync(wrong);
  for(const command of [['init','-b','feat/demo-42'],['-c','user.name=Test','-c','user.email=test@example.invalid','commit','--allow-empty','-m','Another repo']]){
    execFileSync('git',['-C',wrong,...command],{env,stdio:'pipe'});
  }
  git('worktree','add','--force',linked,'feat/demo-42');
  const onRepo=where => ['--id','demo-42','--repo',where,'--repo-name','demo-web'];
  assert.match(run('update',...onRepo(wrong),'--next','错误工作区不许写').stderr,/不是已登记.*--bind-repo/);
  assert.deepEqual(fs.readFileSync(board),original);
  assert.match(run('update',...onRepo(linked),'--next','同仓也不能猜').stderr,/不是已登记的原工作区.*--bind-repo/);
  assert.deepEqual(fs.readFileSync(board),original);
  assert.equal(run('update',...onRepo(linked),'--bind-repo','--next','已人工核实并迁移').status,0);
  assert.equal(card().repos[0].identity,identity);
  assert.match(card().repos[0].workspace,/^[0-9a-f]{64}$/);
  assert.notEqual(card().repos[0].workspace,JSON.parse(original).tasks[0].repos[0].workspace);
});

test('legacy repo entries remain readable; migrate only after manual binding', t => {
  const {write,run,args,card,board} = setup(t);
  const repo={name:'demo-web',branch:'feat/demo-42',ci:'pass'};
  write({version:1,tasks:[{id:'DEMO-42',title:'旧卡',stage:'doing',repos:[repo]}]});
  const before=fs.readFileSync(board);
  assert.equal(run('status','--id','DEMO-42').status,0);
  assert.match(run('start',...args,'--title','旧卡').stderr,/还未绑定/);
  assert.deepEqual(fs.readFileSync(board),before);
  assert.equal(run('start',...args,'--title','旧卡','--bind-repo').status,0);
  assert.match(card().repos[0].identity,/^[0-9a-f]{64}$/);
  assert.equal(card().repos[0].ci,'pass');
  assert.equal(card().stage,'doing');
});

test('an archive without an original repo or branch cannot be rebound by resuming', t => {
  const {args,start,run,card,write,board} = setup(t);
  assert.equal(start().status,0);
  const archived={...card(),stage:'archived'};
  const {branch,workspace,...unscoped}=archived.repos[0];
  for (const repos of [undefined, [], [unscoped]]) {
    write({version:1,tasks:[{...archived,repos}]});
    const original=fs.readFileSync(board);
    const res=run('update',...args,'--stage','doing','--resume-delivery','--next','核对提测');
    assert.equal(res.status,2);
    assert.match(res.stderr,/先核对原仓库与已登记分支/);
    assert.deepEqual(fs.readFileSync(board),original);
  }
});

test('an explicit new delivery round may resume an archived local task without copying it', t => {
  const {args,git,start,run,card,write,board} = setup(t);
  assert.equal(start().status,0);
  assert.equal(run('update','--id','DEMO-42','--stage','archived','--delivery-confirmed',
    '--next','完成本地交付，未发布').status,0);
  const row=card(), oldHistory=row.history;
  row.repos[0]={...row.repos[0],target:'dev',ci:'pass',commit:'a1b2c3d',mr:'merged',url:'https://example.invalid/path'};
  row.repos[1]={name:'other',branch:'feat/other',target:'qa',ci:'unknown'};
  write({version:1,tasks:[row]});
  assert.match(run('update',...args,'--stage','doing','--next','同一功能继续').stderr,/已归档/);
  assert.match(run('update','--id','DEMO-42','--stage','doing','--resume-delivery','--next','同一功能继续').stderr,/原工作区/);
  git('switch','-c','feat/wrong');
  assert.match(run('update',...args,'--stage','doing','--resume-delivery','--next','同一功能继续').stderr,/工作区与已登记分支不同/);
  git('switch','feat/demo-42');
  const updated=run('update',...args,'--stage','doing','--resume-delivery','--next','已另获授权，先核对测试交付');
  assert.equal(updated.status,0,updated.stderr);
  assert.equal(card().stage,'doing');
  assert.deepEqual(card().repos,[{name:'demo-web',branch:'feat/demo-42',identity:row.repos[0].identity,workspace:row.repos[0].workspace},row.repos[1]]);
  assert.deepEqual(card().history.slice(0,oldHistory.length),oldHistory);
  assert.deepEqual(card().history.slice(oldHistory.length).map(e=>e.kind),['note','stage']);
  assert.equal(card().history.at(-2).evidence,'旧提交 a1b2c3d');
  assert.ok(!JSON.stringify(card().history).includes('example.invalid'));
  const resumed=card().history.at(-1);
  assert.equal(resumed.from,'archived'); assert.equal(resumed.to,'doing');
  assert.match(resumed.evidence,/不表示已提测或上线/);
  assert.equal(JSON.parse(fs.readFileSync(board,'utf8')).tasks.length,1);
  assert.equal(run('update',...args,'--stage','doing','--resume-delivery','--next','重复开启').status,2);
});

test('resume keeps a linked snapshot intact and cannot add or replace a repo in the same step',t=>{
  const {args,start,run,card,write,board} = setup(t);
  assert.equal(start().status,0);
  const yunxiao={organizationId:'org',projectId:'web',workItemId:'item',
    url:'https://devops.aliyun.com/projex/web/req/item',status:'进行中',readAt:'2026-01-01T00:00:00Z'};
  write({version:1,tasks:[{...card(),mode:'yunxiao',yunxiao,stage:'archived'}]});
  const original=fs.readFileSync(board);
  const resume=(...options)=>run('update',...args,'--stage','doing','--resume-delivery','--next','核对本地提测范围',...options);
  const link=['--yunxiao','org/web/item'];
  for (const options of [[],['--yunxiao','org/another/item'],[...link,'--add-repo'],[...link,'--bind-repo']]) {
    assert.equal(resume(...options).status,2);
    assert.deepEqual(fs.readFileSync(board),original);
  }
  assert.equal(resume(...link).status,0);
  assert.deepEqual(card().yunxiao,yunxiao);
  assert.equal(card().stage,'doing');
});
