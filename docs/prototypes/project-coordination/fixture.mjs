const names = {main:'验证报告兼容性', review:'报告接入改动审阅', test:'旧版报告回归'};
const agents = {main:'开发助手', review:'审阅助手', test:'验证助手'};
const scene=location.pathname.match(/threads-(running|completed)\.html$/)?.[1];
const key='steer-coordination-conversation-v1'+(scene?'-'+scene:'');
const msg = (role,text) => ({role,text});
const row = (id,name,status,state) => ({id,name,status,state});
function initial(){return {active:'main', drafts:{}, pending:null, checked:false, chats:{
  main:[msg('user','这次报告接入改了什么？重点看已有的验证任务会不会受影响。'),msg('agent','这次收紧的是报告入库的条件，不是任务的执行方式。需要分开看：新任务有没有声明报告契约，以及还在队列里的旧任务回来时会发生什么。'),msg('user','沿用上次的审阅记录，把这两条路径核对一下。'),{role:'agent',text:'新任务的路径已核对。先别把这次检查当作兼容性通过：回归用的是新版报告，没覆盖发布前已经排队的任务。\n\n还差一条证据：用旧版样本补跑一次，看服务端是兼容接收，还是明确拒绝。',open:true,rows:[row('review','报告接入审阅','已核对新任务的声明与入库条件','ok'),row('test','旧版报告回归','缺少旧格式样本的执行结果','warn')]}],
  review:[msg('user','核对报告契约是在任务创建时声明，还是在报告回来后补出来的。'),msg('agent','审阅记录：新任务先声明契约，再接收报告。这能防止把未声明的报告当成成功结果。仅凭这个改动，不能判断发布前已排队的任务是否兼容。')],
  test:[msg('user','这轮回归覆盖了旧版报告吗？'),msg('agent','没有。现有回归使用带声明的新版样本。旧格式样本已经准备好，但还没有送进这条接入路径。')]
}}}
let state;try{if(!scene)state=JSON.parse(sessionStorage.getItem(key))}catch{}if(!state?.chats)state=initial();
// Only newly created threads have a navigation parent. A reused session is
// linked from the turn but keeps its original project entry.
export const parents={test:'main'};
const ordinary={
  relay:['Relay 节点升级','升级前需要确认哪些信息？','先确认目标节点、当前版本和升级窗口，再决定是否执行。'],
  schema:['验证报告字段','报告有哪些必填字段？','这条会话用于核对报告字段，不涉及执行回归。'],
  workspace:['工作区复用策略','先记录工作区复用的约束。','同一会话可以继续使用原工作区，独立写入需要隔离。'],
  release:['发布前检查','发布前还有什么要确认？','先核对验证结果，再决定发布窗口。']
};
for(const [id,[title,prompt,answer]] of Object.entries(ordinary)){names[id]=title;state.chats[id]??=[msg('user',prompt),msg('agent',answer)]}
// The historical fixture carries an 86-second run. Backfill that same turn
// in tabs opened with the earlier preview, without resetting their drafts.
const sample=state.chats.main.find(m=>m.rows?.length===2);
if(sample&&!sample.runStartedAt){sample.runStartedAt='2026-12-24T06:12:34Z';sample.runCompletedAt='2026-12-24T06:14:00Z'}
if(state.pending)state.chats.main[state.pending.index].runStartedAt=new Date(state.pending.start).toISOString();
if(sample){
  const start=scene==='running'?Date.now()-31000:Date.parse(sample.runStartedAt);
  sample.rows[0].started=start+1000;sample.rows[0].ended=start+25000;
  sample.rows[1].started=start+8000;sample.rows[1].ended=start+82000;
  if(scene==='running'){
    sample.runStartedAt=new Date(start).toISOString();delete sample.runCompletedAt;sample.text='';
    Object.assign(sample.rows[1],{ended:null,state:'live',status:'正在比较新旧报告的样本范围'});
    state.chats.test.push(msg('agent','新版样本已核对，正在比对旧版报告。'));
    state.pending={start,index:state.chats.main.indexOf(sample),parallel:true};
  }
}
function save(){try{sessionStorage.setItem(key,JSON.stringify(state))}catch{}}
const pass='旧格式样本被拒绝，没有生成验证成功记录。对发布前已排队的旧任务，不能承诺无缝兼容；发布前应先处理存量任务，或明确重跑策略。';
function run(){if(state.pending){state.chats[state.active].push(msg('agent','同一份旧格式样本已经在验证，不会重复启动。'));return}const start=Date.now();const job={runStartedAt:new Date(start).toISOString(),role:'agent',text:'',open:true,rows:[row('test','旧版报告回归','正在读取旧格式样本','live')]};job.rows[0].started=start;state.chats.main.push(job);state.chats.test.push(msg('agent','收到补跑请求，使用上轮保留的旧格式样本。'));state.pending={start,index:state.chats.main.length-1};}
function tick(){const j=state.pending;if(!j)return;const turn=state.chats.main[j.index],age=Date.now()-j.start,r=turn.rows[0];if(j.parallel){
  const child=turn.rows[1];if(age>=86000){child.state='warn';child.ended=j.start+82000;turn.runCompletedAt=new Date(j.start+86000).toISOString();turn.text=initial().chats.main[3].text;state.pending=null;state.chats.test.push(msg('agent','已核对本轮回归的样本范围。旧格式样本尚未补跑。'));}
  else if(age>=82000&&child.state==='live'){child.state='warn';child.ended=j.start+82000;}
  else if(age>=40000&&child.state==='live'&&child.status!=='正在核对旧格式样本的覆盖记录'){child.status='正在核对旧格式样本的覆盖记录';}
  else return;save();render();return;
}if(age<2500)return;if(age<6500){if(r.status==='正在核对入库结果')return;r.status='正在核对入库结果';state.chats.test.push(msg('agent','样本已提交，正在核对是否出现误入库。'))}else{Object.assign(r,{state:'ok',ended:j.start+6500,status:'已复现拒绝行为，未误记成功'});turn.runCompletedAt=new Date(j.start+6500).toISOString();turn.text=pass;state.chats.test.push(msg('agent',pass));state.pending=null;state.checked=true}save();render()}
function submit(text){const id=state.active,chat=state.chats[id];chat.push(msg('user',text));if(ordinary[id])chat.push(msg('agent',ordinary[id][2]));else if(/补跑|重跑|再跑|跑一次|跑一下|跑一遍/.test(text)&&id!=='review')run();else if(/进度|结果|兼容|影响|旧|回归|报告|样本/.test(text))chat.push(msg('agent',state.pending?'补跑还在进行。'+state.chats.main[state.pending.index].rows[0].status+'。':state.checked?pass:id==='review'?'审阅只覆盖新任务的声明和入库条件。旧任务的行为需要用旧格式样本验证。':'旧任务的结果还没验证。可以沿用旧版报告回归会话补跑，不需要重新审阅新任务。'));else chat.push(msg('agent','这份本地预览没有连接模型。会话里可以查看审阅记录、追问回归进度，或补跑旧版样本。'));state.drafts[id]='';save();render()}

let version=0; const listeners=new Set(); function render(){version++;listeners.forEach(fn=>fn())}
function navigate(id){if(names[id]){state.active=id;save();render()}}
export {agents,names,state,save,submit,navigate,tick};export const subscribe=fn=>{listeners.add(fn);return ()=>listeners.delete(fn)};export const snapshot=()=>version;
