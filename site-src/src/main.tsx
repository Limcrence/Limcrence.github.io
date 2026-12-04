import {useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ArrowLeft, ArrowRight, BookOpen, LoaderCircle} from 'lucide-react';
import BookmarkGuide from './bookmark-guide';
import ReviewApp,{initializeLibrary} from './review-app';
import {deriveSyncIdentity,type SyncIdentity} from './lib/sync-crypto';
import {anon,configured,login,newKey,rest,SCHOOL,session,signOut,TERMS,url} from './lib/account';
import {loadLibrary} from './lib/cloud-library';
import collector from './lib/collector.js?raw';
import './reading.css';
import './daily.css';
import './membership.css';

type Preview={hash:string;report:number;count:number};
type Receipt={hash:string;type:'reading-staged'|'reading-done';count:number;resolve:()=>void;reject:(error:Error)=>void};
function validPreview(value:unknown):value is Preview {
  if(!value||typeof value!=='object')return false;
  const item=value as Preview;
  return typeof item.hash==='string'&&/^[a-f0-9]{64}$/.test(item.hash)&&Number.isSafeInteger(item.report)&&item.report>0&&Number.isInteger(item.count)&&item.count>0&&item.count<=1000;
}
const pairing=new URLSearchParams(location.search).has('collect') && !!window.opener;
const settings={page:new URL('?collect=1',location.href).href,url,anon};
const bookmark='javascript:'+encodeURIComponent('void (function(){'+collector.replace(/^export /gm,'')+'\ncollect('+JSON.stringify(settings)+',readSections,discoverReports);})()');

function Gate(){
  const [auth,setAuth]=useState(session),[accepted,setAccepted]=useState(false),[agree,setAgree]=useState(false);
  const [key,setKey]=useState(''),[issued,setIssued]=useState(()=>session()?(sessionStorage.getItem('reading-pending-key')||''):'');
  const [batch,setBatch]=useState<Preview[]>([]),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const preview=batch[0];
  const [identity,setIdentity]=useState<SyncIdentity|null>(null),[writing,setWriting]=useState(false);
  const [finished,setFinished]=useState(false);
  const [imported,setImported]=useState<number|null>(null);
  const [progress,setProgress]=useState(0);
  const [staged,setStaged]=useState(()=>sessionStorage.getItem('reading-staged')==='yes');
  const claimKey='reading-import-claim';
  const receipt=useRef<Receipt|null>(null),lock=useRef(false),completed=useRef(new Set<string>());
  const firstImport=useRef(false);
  useEffect(()=>{
    if(!pairing)return;
    const parent=window.opener;
    function receive(e:MessageEvent){
      if(e.origin!==SCHOOL || e.source!==parent)return;
      const d=e.data;
      if(d?.type==='reading-preview'){
        const reports:unknown[]=Array.isArray(d.reports)?d.reports:[d];
        if(reports.length&&reports.every(validPreview)&&new Set(reports.map(item=>item.report)).size===reports.length){
          setBatch(reports.map(({hash,report,count})=>({hash,report,count})));
        }
      }else if(d?.type==='reading-error'){
        const error=String(d.message).slice(0,240);
        if(receipt.current && (!d.hash||d.hash===receipt.current.hash))receipt.current.reject(Error(error));
        else if(!d.hash)setMessage(error);
      }else if(receipt.current&&d?.type===receipt.current.type&&d.hash===receipt.current.hash&&d.count===receipt.current.count){
        receipt.current.resolve();
      }
    }
    window.addEventListener('message',receive);
    parent.postMessage({type:'reading-ready'},SCHOOL);
    return ()=>{window.removeEventListener('message',receive);receipt.current?.reject(Error('导入窗口已关闭。'));};
  },[]);
  useEffect(()=>{
    let alive=true;
    if(auth)rest('reading_consents?select=version&version=eq.'+TERMS).then(rows=>{if(alive&&rows.length)setAccepted(true);}).catch(e=>{if(alive)setMessage(e.message);});
    return ()=>{alive=false;};
  },[auth]);
  async function run(action:()=>Promise<void>){
    if(lock.current)return;
    lock.current=true;setBusy(true);setMessage('');
    try{await action();}catch(e){setMessage(e instanceof Error?e.message:'操作失败，请重试。');}
    finally{lock.current=false;setBusy(false);}
  }
  async function enter(create:boolean){
    if(create&&!staged)throw Error('请先读取报告。');
    let code=create?(sessionStorage.getItem('reading-pending-key')||newKey()):key.trim().toLowerCase();
    if(create){sessionStorage.setItem('reading-pending-key',code);}
    let signed;
    if(create){
      try{signed=await login(code,true,sessionStorage.getItem(claimKey)||undefined);}catch(original){try{signed=await login(code);}catch{throw original;}}
    }else signed=await login(code);
    const material=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('review-notes/'+code)));
    sessionStorage.setItem('reading-material:'+signed.user.id,JSON.stringify([...material]));
    if(!create){sessionStorage.removeItem('reading-pending-key');setIssued('');}
    if(create){
      firstImport.current=true;
      const stagedHash=sessionStorage.getItem('reading-staged-hash');
      if(stagedHash)completed.current.add(stagedHash);
      setProgress(batch.filter(item=>completed.current.has(item.hash)).length);
      setIssued(code);setStaged(false);sessionStorage.removeItem('reading-staged');sessionStorage.removeItem('reading-staged-hash');sessionStorage.removeItem(claimKey);
    }
    setAuth(signed);setKey('');
  }
  async function terms(){
    if(!agree||!auth)return;
    try{await rest('reading_consents',{user_id:auth.user.id,version:TERMS});}catch(e){
      if(!(await rest('reading_consents?select=version&version=eq.'+TERMS)).length)throw e;
    }
    setAccepted(true);
    if(firstImport.current&&batch.length)await upload(auth.user.id);
  }
  function send(item:Preview,type:Receipt['type'],request:Record<string,string>){
    if(!pairing||window.opener.closed)throw Error('请回到学校首页，再点一次书签。');
    return new Promise<void>((resolve,reject)=>{
      const timeout=setTimeout(()=>fail(Error('未收到导入确认。已保存的报告会保留，请重试。')),35000);
      function clear(){clearTimeout(timeout);receipt.current=null;}
      function fail(error:Error){clear();reject(error);}
      receipt.current={...item,type,resolve:()=>{clear();resolve();},reject:fail};
      window.opener.postMessage({...request,hash:item.hash},SCHOOL);
    });
  }
  async function stage(){
    if(!configured)throw Error('暂时无法连接错题本，请稍后再试。');
    if(!preview)throw Error('请回到学校首页，再点一次书签。');
    const claim=sessionStorage.getItem(claimKey)||crypto.randomUUID();
    sessionStorage.setItem(claimKey,claim);
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(claim));
    const claimHash=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
    setWriting(true);
    try{
      await send(preview,'reading-staged',{type:'reading-stage',claimHash});
      sessionStorage.setItem('reading-staged','yes');
      sessionStorage.setItem('reading-staged-hash',preview.hash);
      setStaged(true);
    }finally{setWriting(false);}
  }
  async function upload(owner:string){
    if(!batch.length||!pairing||window.opener.closed)throw Error('请回到学校首页，再点一次书签。');
    setWriting(true);
    try{
      for(const item of batch){
        if(completed.current.has(item.hash))continue;
        const pass=await rest('rpc/reading_ticket',{body_hash:item.hash},owner);
        await send(item,'reading-done',{type:'reading-permit',pass});
        completed.current.add(item.hash);
        setProgress(n=>n+1);
      }
      setImported(batch.reduce((total,item)=>total+item.count,0));
      setBatch([]);setFinished(true);
      window.opener.postMessage({type:'reading-finished'},SCHOOL);
    }finally{setWriting(false);}
  }
  async function openReview(){
    if(!auth||!accepted)return;
    const bytes=sessionStorage.getItem('reading-material:'+auth.user.id);
    if(!bytes)throw Error('请退出后使用恢复密钥重新登录。');
    const {library,unmatched}=await loadLibrary();
    if(!library.questions.length)throw Error(unmatched?'报告已保存，当前题号或版本尚未收录。':'尚无报告。请先在学校成绩页点击采集书签。');
    initializeLibrary(library);
    if(unmatched)setMessage('还有 '+unmatched+' 道题已保存，等待题库收录。');
    setIdentity(await deriveSyncIdentity(new Uint8Array(JSON.parse(bytes))));
  }
  function logout(){
    if(auth)sessionStorage.removeItem('reading-material:'+auth.user.id);
    sessionStorage.removeItem('reading-staged');sessionStorage.removeItem('reading-staged-hash');sessionStorage.removeItem(claimKey);setStaged(false);signOut();setAuth(null);setIdentity(null);setKey('');setIssued('');setAgree(false);setAccepted(false);setMessage('');setFinished(false);setImported(null);setProgress(0);completed.current.clear();firstImport.current=false;
  }
  if(auth&&identity)return <><ReviewApp accountId={auth.user.id} syncIdentity={identity} lock={logout}/>{message&&<aside className="member-notice" role="status">{message}<button onClick={()=>setMessage('')}>关闭</button></aside>}</>;
  const waiting=pairing&&!preview&&!finished&&!staged&&!message;
  const showGuide=!pairing&&!preview&&!staged&&!finished&&!issued&&(!auth||accepted);
  const title=preview||waiting||staged||imported!==null?'导入阅读报告':'阅读错题本';
  const questionCount=batch.reduce((total,item)=>total+item.count,0);
  return <main className="member">
    <header className="member-header"><a className="unlock-back" href="/"><ArrowLeft size={15}/>个人空间</a></header>
    <div className={'member-layout'+(showGuide?'':' member-layout--single')}>
      <section className="member-panel" aria-labelledby="member-title">
        <span className="unlock-icon"><BookOpen aria-hidden size={27} strokeWidth={1.4}/></span>
        <h1 id="member-title">{title}</h1>
        {waiting&&<p role="status">正在读取学校报告，请保持两个页面打开。</p>}
        {imported!==null&&<p className="member-step" role="status">已导入 {imported} 道题。</p>}
        {preview&&!auth&&!staged&&<div className="member-step">
          <p>找到 <strong>{batch.length} 份报告、{questionCount} 道题</strong>。先暂存一份作答，请在 10 分钟内领取密钥，同意协议后继续导入。</p>
          <button className="button primary" disabled={busy||writing} onClick={()=>void run(stage)}>{writing?'正在导入…':'同意暂存并首次导入'}</button>
        </div>}
        {!auth&&staged&&<div className="member-step">
          <button className="button primary" disabled={busy} onClick={()=>void run(()=>enter(true))}>领取账号和恢复密钥</button>
          <button className="member-quiet" disabled={busy} onClick={()=>{sessionStorage.removeItem(claimKey);sessionStorage.removeItem('reading-staged');sessionStorage.removeItem('reading-staged-hash');setStaged(false);setBatch([]);setMessage('请回到学校首页，再点一次书签。');}}>重新读取报告</button>
        </div>}
        {!auth&&!waiting&&<div className="member-step member-login"><form onSubmit={e=>{e.preventDefault();void run(()=>enter(false));}}>
          <label htmlFor="restore">{preview||staged?'已有账号？输入恢复密钥':'恢复密钥'}</label>
          <input id="restore" type="password" placeholder="xxxxx-xxxxx-xxxxx-xxxxx" autoComplete="current-password" autoCapitalize="none" spellCheck={false} required value={key} onChange={e=>setKey(e.target.value)}/>
          <button className="button primary" disabled={!key||busy||writing}>{busy&&!preview?'正在登录…':'用密钥登录'}{busy&&!preview?<LoaderCircle className="spin" size={16}/>:<ArrowRight size={16}/>}</button>
        </form></div>}
        {issued&&<div className="member-step">
          <h2>保存恢复密钥</h2><code className="member-key">{issued}</code><p>换设备时用这串密钥登录，请妥善保管。</p>
          {auth&&<button className="button" onClick={()=>{sessionStorage.removeItem('reading-pending-key');setIssued('');}}>我已保存密钥</button>}
        </div>}
        {auth&&!accepted&&<section className="member-step">
          <h2>使用协议</h2><p className="terms-version">版本 {TERMS}</p>
          <p>我仅导入本人有权查看的报告，限个人学习使用，尊重学校及题目权利人的使用要求。题号、版本、作答、判分和复习进度将保存至 Supabase，学校登录凭据留在学校站点。</p>
          <p>解析供复习参考，成绩与判分以学校记录为准。我会保管恢复密钥并备份重要笔记。服务可能中断，运营者依法承担其应承担的责任。</p>
          <label className="check"><input type="checkbox" checked={agree} onChange={e=>setAgree(e.target.checked)}/>我已阅读并同意本版协议</label>
          <button className="button primary" disabled={!agree||busy} onClick={()=>void run(terms)}>同意并继续</button>
        </section>}
        {auth&&accepted&&!waiting&&<div className="member-step">
          {preview&&<p role="status">{progress?`已导入 ${progress} / ${batch.length} 份报告`:`找到 ${batch.length} 份报告、${questionCount} 道题`}。</p>}
          {preview?<button className="button primary" disabled={busy||writing} onClick={()=>void run(()=>upload(auth.user.id))}>{writing?'正在导入…':progress?'继续导入':'全部导入'}</button>:
            <button className="button primary" disabled={busy||!!issued} onClick={()=>void run(openReview)}>进入我的复习 <ArrowRight size={16}/></button>}
        </div>}
        {message&&<p role="status" className="member-message">{message}</p>}
        {auth&&<button className="member-quiet member-signout" disabled={busy||writing} onClick={logout}>退出账号</button>}
      </section>
      {showGuide&&<BookmarkGuide href={bookmark}/>}
    </div>
  </main>;
}
if(import.meta.env.PROD&&'serviceWorker' in navigator)void navigator.serviceWorker.register('/reading/sw.js',{scope:'/reading/'}).catch(()=>{});
createRoot(document.getElementById('root')!).render(<Gate/>);
