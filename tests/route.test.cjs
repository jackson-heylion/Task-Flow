// Exercise the optional read-only checker through the command the Skill uses.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

const script = path.join(__dirname,'..','task-flow','scripts','route.py');
const defaults = {production:'master',test:'stg','task-branch':'feat/SHOP-42',
  target:'stg',intent:'merge',role:'product',gate:'direct'};
function run(changes) {
  const args = Object.entries({...defaults,...changes}).flatMap(([k,v]) =>
    v===undefined ? [] : v===true ? ['--'+k] : ['--'+k,v]);
  const result = spawnSync(process.env.PYTHON || 'python3',['-B',script,...args],{encoding:'utf8'});
  if (result.error) throw result.error;
  return result;
}

for(const [label,changes,route] of [
  ['feature into test',{},'TEST_DIRECT'],
  ['repair into test',{'task-branch':'fix/BUG-1'},'TEST_DIRECT'],
  ['custom task and targets',{'task-branch':'task/X',test:'qa/canary',target:'qa/canary',production:'main'},'TEST_DIRECT'],
  ['product asks for production',{target:'master'},'REVIEW'],
  ['lead with verified access',{target:'master',role:'lead'},'PROD_DIRECT'],
  ['role not verified',{target:'master',role:undefined},'REVIEW'],
  ['developer is not necessarily lead',{target:'master',role:'other'},'REVIEW'],
  ['lead without verified access',{target:'master',role:'lead',gate:undefined},'REVIEW'],
  ['lead explicitly asks for review',{target:'master',role:'lead',intent:'review'},'REVIEW'],
  ['protected test requires MR',{gate:'mr'},'MR'],
  ['lead on MR-only production',{target:'master',role:'lead',gate:'mr'},'MR'],
  ['product still needs review on MR-only production',{target:'master',gate:'mr'},'REVIEW'],
  ['extra review required on test',{gate:'review'},'REVIEW'],
  ['extra review required on production',{target:'master',role:'lead',gate:'review'},'REVIEW'],
  ['production only',{target:'main',production:'main',test:undefined,'no-test':true},'REVIEW'],
  ['one branch, no test fallback',{test:undefined,'no-test':true},'HOLD'],
  ['test is never the production source',{'task-branch':'stg',target:'master',role:'lead'},'HOLD'],
  ['cannot treat production as a task',{'task-branch':'master'},'HOLD'],
  ['same environment names',{production:'stg'},'HOLD'],
  ['unknown target',{target:'Stg'},'HOLD'],
  ['unknown test rules',{gate:undefined},'HOLD'],
  ['blocked by checks',{target:'master',role:'lead',gate:'blocked'},'HOLD'],
  ['unverified branch shorthand',{production:'origin/stg'},'HOLD']
]) test(label,()=>{
  const {status,stdout,stderr}=run(changes);
  assert.equal(status,route==='HOLD'?1:0,stderr);
  assert.equal(stdout.split(' ')[0],route);
});

test('incomplete setup or missing intent never implies permission',()=>{
  for (const changes of [{test:undefined},{production:undefined},{intent:undefined},
    {target:undefined},{'task-branch':undefined},{'no-test':true}]) {
    const {status,stdout,stderr}=run(changes);
    assert.equal(status,2,stderr);
    assert.equal(stdout,'');
  }
});
