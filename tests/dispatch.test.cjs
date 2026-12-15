const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawnSync,execFileSync}=require('node:child_process');

const boardScripts=path.join(__dirname,'..','task-flow','board');
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('GIT_')));
const python=process.env.PYTHON || 'python3';

function fixture(t) {
  const tmp=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'tf-pm-routing-')));
  t.after(()=>fs.rmSync(tmp,{force:true,recursive:true}));
  const repo=path.join(tmp,'repository'), board=path.join(tmp,'board.json');
  const git=(dir,...args)=>execFileSync('git',['-C',dir,...args],{env,encoding:'utf8', stdio:['ignore','pipe','pipe']}).trimEnd();
  fs.mkdirSync(repo);
  git(repo,'init','-q','-b','main');
  git(repo,'config','user.name','合成作者');
  git(repo,'config','user.email','synthetic@example.invalid');
  fs.writeFileSync(path.join(repo,'feature.txt'),'baseline\n');
  git(repo,'add','feature.txt');
  git(repo,'commit','-qm','synthetic base');
  const sha=git(repo,'rev-parse','HEAD');
  git(repo,'remote','add','origin','https://example.invalid/never-contact');
  git(repo,'update-ref','refs/remotes/origin/main',sha);
  git(repo,'switch','-qc','task/unrelated');
  fs.writeFileSync(board,JSON.stringify({version:1,tasks:[]}));
  const read=()=>JSON.parse(fs.readFileSync(board));
  const replace=f=>{const data=read();f(data.tasks);fs.writeFileSync(board,JSON.stringify(data));};
  const run=(script,args,status=0)=>{
    const r=spawnSync(python,['-B',path.join(boardScripts,script+'.py'),...args],{env,encoding:'utf8'});
    assert.equal(r.status,status,r.stdout+r.stderr);
    return r.stdout+r.stderr;
  };
  const track=(action,id,dir,...args)=>run('track',[action,'--board',board,'--id',id,'--repo',dir,'--repo-name','product-app',...args]);
  const plan=(intent,args=[],status=0)=>JSON.parse(run('dispatch',['--board',board,'--repo',repo,'--repo-name','product-app','--intent',intent,'--json',...args],status));
  const add=(id,title=id)=>{
    const worktree=path.join(tmp,id.toLowerCase());
    git(repo,'worktree','add','-qb','task/'+id,worktree,sha);
    track('start',id,worktree,'--title',title);
    return worktree;
  };
  const state=(...dirs)=>({
    board:fs.readFileSync(board,'utf8'), refs:git(repo,'show-ref'),
    trees:git(repo,'worktree','list','--porcelain'), stash:git(repo,'stash','list'),
    treesData:dirs.map(dir=>[git(dir,'rev-parse','HEAD'),git(dir,'status','--porcelain=v1'),git(dir,'diff','--cached'),git(dir,'diff'),
      ...git(dir,'ls-files','--others','--exclude-standard').split('\n').filter(Boolean).map(file=>[file,fs.readFileSync(path.join(dir,file),'utf8')])])
  });
  return {tmp,repo,board,git,track,plan,add,run,state,replace,sha,read};
}

test('PM 继续刚预览过的任务：自动找到另一工作区，不切换或携带眼前的草稿',t=>{
  const {repo,git,add,plan,state}=fixture(t);
  const old=add('SHOP-42','会员导出');
  fs.writeFileSync(path.join(repo,'feature.txt'),'already staged\n');
  git(repo,'add','feature.txt');
  fs.appendFileSync(path.join(repo,'feature.txt'),'not staged\n');
  fs.writeFileSync(path.join(repo,'draft.txt'),'new file from unrelated task\n');
  const before=state(repo,old);
  let out=plan('continue',['--id','SHOP-42']);
  assert.equal(out.code,'READY_CONTINUE');
  assert.equal(out.worktree,old);
  assert.equal(out.branch,'task/SHOP-42');
  assert.match(out.action,/找到原任务/);
  assert.match(out.why,/不另建/);
  assert.deepEqual(state(repo,old),before);
});

test('PM 原任务可续改已认领的草稿；未核实或混有别人的草稿时先停',t=>{
  const {repo,git,add,plan,state}=fixture(t);
  const old=add('one');
  fs.writeFileSync(path.join(old,'feature.txt'),'staged\n');
  git(old,'add','feature.txt');
  fs.appendFileSync(path.join(old,'feature.txt'),'unstaged\n');
  fs.writeFileSync(path.join(old,'draft.txt'),'untracked\n');
  const before=state(repo,old);
  const hold=plan('continue',['--id','one'],1);
  assert.equal(hold.code,'HOLD_DRAFT');
  assert.deepEqual(hold.changes,{staged:1,unstaged:1,untracked:1});
  assert.equal(plan('continue',['--id','one','--own-draft']).code,'READY_CONTINUE');
  assert.deepEqual(state(repo,old),before);
});

test('PM 跨对话给出两个同名候选，说“都不是”不擅自新建',t=>{
  const {repo,add,plan,state}=fixture(t);
  const a=add('EXPORT-1','导出清单'), b=add('EXPORT-2','导出清单');
  const before=state(repo,a,b);
  const out=plan('continue',['--id','EXPORT-1','--id','EXPORT-2'],1);
  assert.equal(out.code,'ASK_TASK');
  assert.deepEqual(out.choices.map(x=>x.id),['EXPORT-1','EXPORT-2']);
  assert.equal(plan('unclear',[],1).code,'ASK_TASK');
  assert.equal(plan('continue',['--id','EXPORT-1','--id','NO-LONGER-HERE'],1).code,'ASK_TASK');
  assert.deepEqual(state(repo,a,b),before);
});

test('PM 临时插单：先问，确认后基于已核实版本另开，原改动不丢',t=>{
  const {tmp,repo,sha,add,git,plan,track,state,read}=fixture(t);
  const old=add('filter','原筛选');
  fs.writeFileSync(path.join(old,'draft.txt'),'original preview draft\n');
  const before=state(repo,old);
  const draft=plan('new',['--id','export'],1);
  assert.equal(draft.code,'ASK_NEW');
  assert.match(draft.why,/请确认/);
  assert.deepEqual(state(repo,old),before);
  const proposal=plan('new',['--confirm-new','--id','export','--base-ref','refs/remotes/origin/main']);
  assert.equal(proposal.code,'READY_NEW');
  assert.equal(proposal.baseSha,sha);
  assert.deepEqual(state(repo,old),before);
  const isolated=path.join(tmp,'isolated-export');
  git(repo,'worktree','add','-qb',proposal.branch,isolated,proposal.baseSha);
  track('start',proposal.task,isolated,'--title','会员导出');
  assert.deepEqual(read().tasks.map(x=>x.id),['filter','export']);
  assert.equal(fs.readFileSync(path.join(old,'draft.txt'),'utf8'),'original preview draft\n');
  assert.ok(!fs.existsSync(path.join(isolated,'draft.txt')));
  assert.equal(plan('continue',['--id','export']).worktree,isolated);
});

test('明确叫停和只问状态都不撤回、不删草稿、不动看板',t=>{
  const {repo,add,plan,state,run,board}=fixture(t);
  const old=add('one');
  fs.writeFileSync(path.join(old,'draft.txt'),'retain');
  const before=state(repo,old);
  assert.equal(plan('stop').code,'STOP');
  assert.match(run('track',['status','--board',board,'--id','one']),/one/);
  assert.deepEqual(state(repo,old),before);
});

test('登记与开工判断双重保护正式、测试和另一任务已占用的分支',t=>{
  const {repo,git,add,plan,run,board,replace,state}=fixture(t);
  const bound=add('old');
  git(repo,'tag','task/old');
  git(repo,'tag','main');
  assert.equal(git(bound,'symbolic-ref','HEAD'),'refs/heads/task/old');
  git(repo,'branch','task/parent');
  git(repo,'update-ref','refs/remotes/origin/task/reports/child',git(repo,'rev-parse','HEAD'));
  git(repo,'remote','add','team/origin','https://example.invalid/another');
  git(repo,'update-ref','refs/remotes/team/origin/task/secret',git(repo,'rev-parse','HEAD'));
  const before=state(repo,bound);
  for (const branch of ['task/parent/child','task/reports','task/secret/child']) {
    assert.equal(plan('new',['--confirm-new','--id','new','--new-branch',branch,'--base-ref','refs/remotes/origin/main'],1).code,'HOLD_BRANCH');
  }
  assert.match(run('track',['start','--board',board,'--id','new','--title','新需求','--repo',bound,'--repo-name','product-app'],2),/被另一张任务占用/);
  assert.equal(plan('new',['--confirm-new','--id','new','--new-branch','task/old','--base-ref','refs/remotes/origin/main'],1).code,'HOLD_BRANCH');
  assert.equal(plan('new',['--confirm-new','--id','new','--new-branch','acceptance','--environment','acceptance','--base-ref','refs/remotes/origin/main'],1).code,'HOLD_BRANCH');
  assert.equal(plan('new',['--confirm-new','--id','new','--base-ref','main'],1).code,'HOLD_BASE');
  assert.equal(plan('new',['--confirm-new','--id','new','--new-branch','HEAD','--base-ref','refs/remotes/origin/main'],1).code,'HOLD_VERIFY');
  assert.deepEqual(state(repo,bound),before);
  replace(tasks=>tasks.push({id:'shell',title:'待开始',stage:'todo'}));
  assert.match(run('track',['update','--board',board,'--id','shell','--next','登记','--repo',bound,'--repo-name','product-app'],2),/被另一张任务占用/);
  git(repo,'switch','-q','main');
  assert.match(run('track',['start','--board',board,'--id','new','--title','新需求','--repo',repo,'--repo-name','product-app'],2),/共用分支不能登记/);
  replace(tasks=>tasks[0].repos[0].branch='main');
  assert.equal(plan('continue',['--id','old'],1).code,'HOLD_BRANCH');
  git(repo,'switch','-qc','acceptance');
  assert.match(run('track',['start','--board',board,'--id','new','--title','新需求','--repo',repo,'--repo-name','product-app','--environment','acceptance'],2),/共用分支不能登记/);
});

test('仅远端跟踪、缺原绑定、迁移旧卡或分支不可用：不自作主张续改',t=>{
  const {repo,git,add,plan,replace,state,sha}=fixture(t);
  const x=add('old');
  const before=state(repo,x);
  git(repo,'worktree','lock','--reason','temporary',x);
  assert.equal(plan('continue',['--id','old'],1).code,'HOLD_WORKSPACE');
  git(repo,'worktree','unlock',x);
  assert.deepEqual(state(repo,x),before);
  git(repo,'worktree','remove',x);
  assert.match(plan('continue',['--id','old'],1).why,/没有已打开的原工作区/);
  git(repo,'branch','-d','task/old');
  git(repo,'update-ref','refs/remotes/origin/task/old',sha);
  assert.match(plan('continue',['--id','old'],1).why,/只有上次看到的远端分支/);
  replace(tasks=>delete tasks[0].repos[0].workspace);
  assert.equal(plan('continue',['--id','old'],1).code,'HOLD_BINDING');
});

test('仓库已进入真实合并或 rebase 冲突，草稿通过核对也不继续',t=>{
  for (const action of ['merge','rebase']) {
    const {repo,git,add,plan,state,sha}=fixture(t);
    const x=add('old');
    fs.writeFileSync(path.join(x,'feature.txt'),'task version\n');
    git(x,'add','feature.txt'); git(x,'commit','-qm','task change');
    git(repo,'branch','conflict-source',sha);
    git(repo,'switch','-q','conflict-source');
    fs.writeFileSync(path.join(repo,'feature.txt'),'different version\n');
    git(repo,'add','feature.txt'); git(repo,'commit','-qm','other change');
    assert.throws(()=>git(x,action,'conflict-source'));
    const before=state(repo,x);
    assert.equal(plan('continue',['--id','old','--own-draft'],1).code,'HOLD_GIT');
    assert.deepEqual(state(repo,x),before);
  }
});

test('生产已合入、审核已关闭和归档不自动继续；已核实只提测可回原任务',t=>{
  const {add,plan,replace}=fixture(t);
  add('old');
  replace(tasks=>Object.assign(tasks[0].repos[0],{mr:'merged',target:'master'}));
  assert.equal(plan('continue',['--id','old','--test-branch','stg'],1).code,'ASK_DELIVERY');
  assert.equal(plan('continue',['--id','old','--test-branch','master'],1).code,'ASK_DELIVERY');
  replace(tasks=>Object.assign(tasks[0].repos[0],{mr:'merged',target:'stg'}));
  assert.equal(plan('continue',['--id','old','--test-branch','stg']).code,'READY_CONTINUE');
  replace(tasks=>Object.assign(tasks[0].repos[0],{mr:'closed'}));
  assert.equal(plan('continue',['--id','old','--test-branch','stg'],1).code,'ASK_DELIVERY');
  replace(tasks=>tasks[0].stage='archived');
  assert.equal(plan('continue',['--id','old'],1).code,'ASK_DELIVERY');
});

test('云效只按完整组织/项目/内部 ID 选卡，同号不串；没有云效写操作',t=>{
  const {add,plan,replace,repo,state}=fixture(t);
  const a=add('a'), b=add('b');
  replace(tasks=>tasks.forEach((t,i)=>{
    t.mode='yunxiao';
    t.yunxiao={organizationId:'org',projectId:i?'orders':'members',workItemId:'42',serialNumber:'SHOP-42'};
  }));
  const before=state(repo,a,b);
  assert.equal(plan('continue',['--id','a'],1).code,'HOLD_BINDING');
  assert.equal(plan('continue',['--yunxiao','org/members/42']).worktree,a);
  assert.equal(plan('continue',['--yunxiao','org/orders/42']).worktree,b);
  assert.equal(plan('continue',['--yunxiao','org/members/42','--yunxiao','org/orders/42'],1).code,'ASK_TASK');
  assert.deepEqual(state(repo,a,b),before);
});

test('新建云效交付须另确认，复用准确的待开始工单卡，不创建或修改工单',t=>{
  const {plan,replace,repo,state}=fixture(t);
  replace(tasks=>tasks.push({id:'ticket',title:'原云效工单',stage:'todo',mode:'yunxiao',
    yunxiao:{organizationId:'org',projectId:'orders',workItemId:'42'}}));
  const before=state(repo);
  const args=['--confirm-new','--id','ticket','--base-ref','refs/remotes/origin/main'];
  assert.equal(plan('new',args,1).code,'HOLD_BINDING');
  assert.equal(plan('new',[...args,'--new-ticket','org/members/42'],1).code,'HOLD_BINDING');
  assert.equal(plan('new',[...args,'--new-ticket','org/orders/42']).code,'READY_NEW');
  assert.deepEqual(state(repo),before);
});

test('看板没找到，只给下一步；不擅自创建或把预览补成新任务',t=>{
  const {board,repo,git,plan}=fixture(t);
  fs.unlinkSync(board);
  const before=git(repo,'show-ref');
  assert.equal(plan('continue',['--id','lost'],1).code,'HOLD_BOARD');
  assert.equal(plan('new',['--confirm-new','--id','new','--base-ref','refs/remotes/origin/main'],1).code,'HOLD_BOARD');
  assert.ok(!fs.existsSync(board));
  assert.equal(git(repo,'show-ref'),before);
});

test('同一分支被人为强制打开两份，不任取其中一个',t=>{
  const {tmp,repo,add,plan,git,state}=fixture(t);
  const original=add('old'), other=path.join(tmp,'duplicate');
  git(repo,'worktree','add','-q','--force',other,'task/old');
  const before=state(repo,original,other);
  const out=plan('continue',['--id','old'],1);
  assert.equal(out.code,'HOLD_WORKSPACE');
  assert.match(out.why,/多个工作区/);
  assert.deepEqual(state(repo,original,other),before);
});

test('任务分支换了目录，原草稿还留在原处：不误认新目录为原工作区',t=>{
  const {tmp,repo,add,plan,git,state,run,board,replace}=fixture(t);
  const original=add('old');
  fs.writeFileSync(path.join(original,'draft.txt'),'原草稿不跟着分支走');
  git(original,'switch','-qc','task/holding');
  const moved=path.join(tmp,'moved');
  git(repo,'worktree','add','-q',moved,'task/old');
  const before=state(repo,original,moved);
  const out=plan('continue',['--id','old','--own-draft'],1);
  assert.equal(out.code,'HOLD_WORKSPACE');
  assert.match(out.why,/不是原来登记的工作区/);
  assert.match(run('track',['update','--board',board,'--id','old','--next','不应更新','--repo',moved,'--repo-name','product-app'],2),/不是已登记的原工作区/);
  assert.deepEqual(state(repo,original,moved),before);
  replace(tasks=>delete tasks[0].repos[0].workspace);
  assert.equal(plan('continue',['--id','old'],1).code,'HOLD_BINDING');
  run('track',['start','--board',board,'--id','old','--bind-repo','--repo',moved,'--repo-name','product-app']);
  assert.equal(plan('continue',['--id','old']).worktree,moved);
  assert.equal(fs.readFileSync(path.join(original,'draft.txt'),'utf8'),'原草稿不跟着分支走');
});

test('旧看板有仓库身份但没有分支，更新下一步也不能把它绑定到共用或已占分支',t=>{
  const {repo,add,git,replace,run,board,state}=fixture(t);
  const bound=add('old');
  replace(tasks=>tasks.push({id:'legacy',title:'历史卡',stage:'doing',
    repos:[{name:'product-app',identity:tasks[0].repos[0].identity}]}));
  const args=dir=>['update','--board',board,'--id','legacy','--repo',dir,'--repo-name','product-app','--next','写下一步'];
  const before=state(repo,bound);
  assert.match(run('track',args(bound),2),/另一张任务占用/);
  assert.deepEqual(state(repo,bound),before);
  git(repo,'switch','-q','main');
  const shared=state(repo,bound);
  assert.match(run('track',args(repo),2),/共用分支不能登记/);
  assert.deepEqual(state(repo,bound),shared);
});
