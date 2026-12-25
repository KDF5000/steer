import React,{useEffect,useState,useSyncExternalStore} from 'react';
import {createRoot} from 'react-dom/client';
import {ChevronDown,ChevronRight,Folder,Split,ArrowUpRight,LoaderCircle,CircleCheck} from 'lucide-react';
import {ChatView} from '@/app/fusion/page'; // exposed only in the preview build
import {SidebarProvider,Sidebar,SidebarHeader,SidebarContent,SidebarFooter,SidebarGroup,SidebarGroupLabel,SidebarInset,SidebarMenu,SidebarMenuButton,SidebarMenuItem,useSidebar} from '@/components/ui/sidebar';
import {I18nProvider,setInterfaceLanguage} from '@/lib/i18n';
import {agents,names,parents,state,save,navigate,submit,tick,subscribe,snapshot} from './fixture.mjs';

const profiles=Object.entries(agents).map(([id,name])=>({id,name,role:'Coding assistant',runtime:'Claude Code',runtimeProvider:'claude-code',runtimeId:'preview/claude',state:'online',model:'Sonnet',workspaceKind:'git'}));
const choices=[{provider:'claude-code',runtimeId:'preview/claude',label:'Claude Code',value:'claude',models:['Sonnet','Opus'],defaultModel:'Sonnet'}];
const project={id:'steer',name:'Steer',workspaceKind:'git',workspaceSource:'workspace/steer',workspaceRef:'main',executionMode:'session_worktree'};
const noop=()=>{};
function TaskRows({message}) {
  const live=message.rows.some(r=>r.state==='live');
  const [now,clock]=useState(Date.now);useEffect(()=>{if(!live)return;clock(Date.now());const timer=setInterval(()=>clock(Date.now()),1000);return()=>clearInterval(timer)},[live]);
  const active=message.rows.filter(r=>r.state==='live').length;
  return <section className="parallel-group"><div className="parallel-caption"><Split size={14} aria-hidden="true"/><span>{message.rows.length} 个子会话 · {active?`${active} 个处理中`:'全部完成'}</span></div><ul className="child-sessions" aria-label="本轮子会话">{message.rows.map(r=>{
    const running=r.state==='live';
    const status=running?'执行中':'已结束';
    const start=r.started??Date.parse(message.runStartedAt);const end=r.ended??(r.state==='live'?now:Date.parse(message.runCompletedAt));const sec=Math.max(0,Math.floor((end-start)/1000));
    return <li key={r.id}><button type="button" onClick={()=>navigate(r.id)} aria-label={'打开'+names[r.id]+'，'+status}>
      {running?<LoaderCircle className="thread-mark live" size={15} aria-hidden="true"/>:<CircleCheck className="thread-mark done" size={15} aria-hidden="true"/>}<b>{names[r.id]}</b><span className="field-sep" aria-hidden="true">·</span><span className="thread-progress"><small>{r.state==='warn'?'已核对本轮回归的样本范围':r.status}</small>{' '}<span className="thread-tail"><span aria-hidden="true">·</span><time><span className="clock-label">{running?'已运行':'用时'}</span>{Number.isFinite(sec)?`${Math.floor(sec/60)?Math.floor(sec/60)+'m ':''}${sec%60}s`:'—'}</time><ChevronRight size={12} aria-hidden="true"/></span></span>
    </button></li>;
  })}</ul></section>;
}
function ProjectSessions({active}) {
  const sidebar=useSidebar();
  const [openProject,setProject]=useState(true),[all,setAll]=useState(false),[expanded,setExpanded]=useState({});
  useEffect(()=>{setProject(true);if(parents[active])setExpanded(prev=>({...prev,[parents[active]]:true}))},[active]);
  const open=id=>{navigate(id);sidebar.setOpenMobile(false)};
  const roots=Object.keys(names).filter(id=>!parents[id]);
  const currentRoot=parents[active]||active;
  const recent=roots.slice(0,5);
  if(!recent.includes(currentRoot))recent[recent.length-1]=currentRoot;
  return <SidebarMenu className="project-nav"><SidebarMenuItem><SidebarMenuButton aria-expanded={openProject} onClick={()=>setProject(!openProject)}><Folder/>Steer<ChevronDown className={!openProject?'closed':''} size={13}/></SidebarMenuButton></SidebarMenuItem>
    {openProject&&(all?roots:recent).map(id=>{
      const linked=new Map();for(const m of state.chats[id])for(const row of m.rows||[])linked.set(row.id,row);
      const live=[...linked.values()].filter(r=>r.state==='live').length;
      const isOpen=Boolean(expanded[id]);
      return <SidebarMenuItem className="project-session" key={id}>
        <div className="session-line" data-current={active===id}>
          <SidebarMenuButton className="session-title" aria-current={active===id?'page':undefined} onClick={()=>open(id)} title={names[id]}><span>{names[id]}</span></SidebarMenuButton>
          {linked.size>0&&<button type="button" className="session-expander" aria-controls={'links-'+id} aria-expanded={isOpen} aria-label={(isOpen?'收起':'展开')+names[id]+'的关联会话'} title={`${linked.size} 个关联会话${live?'，'+live+' 个处理中':''}`} onClick={()=>setExpanded(prev=>({...prev,[id]:!prev[id]}))}>{live>0?<span>{live} 项处理中</span>:null}<ChevronDown size={13}/></button>}
        </div>
        {linked.size>0&&<ul className="session-links" id={'links-'+id} hidden={!isOpen}>{[...linked.values()].map(r=>{const owned=parents[r.id]===id,here=owned&&active===r.id,Icon=!owned?ArrowUpRight:r.state==='live'?LoaderCircle:CircleCheck;return <li key={r.id}><button aria-current={here?'page':undefined} title={owned?names[r.id]:'打开已有会话：'+names[r.id]} onClick={()=>open(r.id)}><Icon size={13} className={owned&&r.state==='live'?'thread-mark live':''}/><span>{names[r.id]}</span>{!owned&&<small>已有会话</small>}</button></li>})}</ul>}
      </SidebarMenuItem>})}
    {openProject&&roots.length>5&&<li><button className="ws-session-list-more nav-more" aria-expanded={all} onClick={()=>setAll(!all)}><ChevronDown size={13}/>{all?'收起更多':`再显示 ${roots.length-5} 个会话`}</button></li>}
  </SidebarMenu>;
}
function Preview(){const rev=useSyncExternalStore(subscribe,snapshot);const id=state.active;const sidebar=useSidebar();const [settings,change]=useState({});const setting=settings[id]||{};const agent=profiles.find(a=>a.id===(setting.agent||id))||profiles[0];const [inputRevision,advance]=useState(0);const [pictures,setPictures]=useState([]);useEffect(()=>{tick();const timer=setInterval(tick,500);return()=>clearInterval(timer)},[]);useEffect(()=>{setPictures([])},[id]);
 const messages=state.chats[id].map((m,i)=>({...m,id:id+'-'+i,status:m.rows&&!m.runCompletedAt?'running':'succeeded',activity:'Working',activityLog:m.rows ? [{id:'dispatch',kind:'update',label:m.rows.length>1?'沿用上次的审阅记录，分别核对新任务和旧版报告。':'已将旧格式样本交给原回归会话补跑。'}, ...(!m.rows.some(r=>r.state==='live')?[{id:'collect',kind:'update',label:'已收到子会话回报，汇总本轮结论。'}]:[])] : [],previewRow:m}));
 const setDraft=text=>{state.drafts[id]=text;save()};const update=patch=>change(prev=>({...prev,[id]:{...prev[id],...patch}}));
 return <><Sidebar collapsible="offcanvas" className="ws-sidebar"><SidebarHeader className="ws-sidebar-header"><div className="ws-workspace-switcher"><span className="ws-logo">S</span><span><strong>Steer</strong><small>研发工作区</small></span></div></SidebarHeader><SidebarContent><SidebarGroup className="ws-project-navigation"><SidebarGroupLabel>项目</SidebarGroupLabel><ProjectSessions active={id}/></SidebarGroup></SidebarContent><SidebarFooter><small style={{padding:8,color:'#858995'}}>本地预览 · 示例数据</small></SidebarFooter></Sidebar><SidebarInset className="ws-main"><ChatView key={id} sessionId={id} sessionTitle={names[id]} parentConversationId={id==='test'?'main':null} agents={profiles} agent={agent} modelOverride={setting.model||null} reasoningEffort={setting.effort||null} onReasoningEffort={effort=>update({effort})} onRefreshRuntimes={noop} modelRuntimes={choices} projectRuntimeChoices={choices} projects={[project]} project="steer" messages={messages} autoApprove={false} onApprovalPolicyChange={noop} runtimeLabel="Claude Code" machineName="Relay" executionWorkDir="workspace/steer" sessionLoading={false} input={state.drafts[id]||''} inputRevision={inputRevision} readDraftInput={()=>state.drafts[id]||''} onDraftInput={setDraft} images={pictures} working={false} onAgentModel={(agent,model)=>update({agent,model})} onDelegationSession={navigate} onProject={noop} onAddProject={noop} onInput={setDraft} onImages={files=>setPictures(prev=>[...prev,...files.map(file=>({id:String(Math.random()),file,url:URL.createObjectURL(file)}))])} onRemoveImage={key=>setPictures(prev=>prev.filter(x=>x.id!==key))} onSend={async options=>{const text=state.drafts[id]?.trim();if(!text&&!pictures.length)return false;submit(text||'查看附件');setPictures([]);advance(x=>x+1);return true}} onRetry={submit} onStop={noop} onNotice={noop} onToggleSidebar={sidebar.toggleSidebar} previewTasks={m=><TaskRows message={m.previewRow}/>} /></SidebarInset></>}
setInterfaceLanguage('zh-CN');createRoot(document.getElementById('root')).render(<I18nProvider><SidebarProvider className="ws" style={{'--sidebar-width':'264px'}}><Preview/></SidebarProvider></I18nProvider>);
