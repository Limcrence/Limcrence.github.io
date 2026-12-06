import {useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ArrowLeft, ArrowRight, BookOpen, Check} from 'lucide-react';
import BookmarkGuide from './bookmark-guide';
import {RecoveryKey} from './recovery-key';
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
type Loading={label:string;done:number;total?:number};
function validPreview(value:unknown):value is Preview {
  if(!value||typeof value!=='object')return false;
  const item=value as Preview;
  return typeof item.hash==='string'&&/^[a-f0-9]{64}$/.test(item.hash)&&Number.isSafeInteger(item.report)&&item.report>0&&Number.isInteger(item.count)&&item.count>0&&item.count<=1000;
}
const pairing=new URLSearchParams(location.search).has('collect') && !!window.opener;
const settings={page:new URL('?collect=1',location.href).href,url,anon};
const bookmark='javascript:'+encodeURIComponent('void (function(){'+collector.replace(/^export /gm,'')+'\ncollect('+JSON.stringify(settings)+',readSections,discoverReports);})()');

function ProgressLine({label,done,total}:Loading){
  return <div className="member-progress">
    <p role="status">{label}</p>
    <progress aria-label={label} value={total===undefined?undefined:done} max={total??1}/>
  </div>;
}

function Gate(){
  const [auth,setAuth]=useState(session),[accepted,setAccepted]=useState<boolean|null>(()=>session()?null:false),[agree,setAgree]=useState(false);
  const [key,setKey]=useState(''),[issued,setIssued]=useState(()=>session()?(sessionStorage.getItem('reading-pending-key')||''):'');
  const [mode,setMode]=useState<'new'|'existing'>('new');
  const [loading,setLoading]=useState<Loading|null>(null);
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
    if(auth&&accepted===null)hasConsent(auth.user.id).then(value=>{if(alive)setAccepted(value);}).catch(e=>{if(alive)setMessage(e.message);});
    return ()=>{alive=false;};
  },[auth,accepted]);
  async function hasConsent(owner:string){
    const rows=await rest('reading_consents?select=version&version=eq.'+TERMS,undefined,owner);
    return rows.length>0;
  }
  async function run(action:()=>Promise<void>){
    if(lock.current)return;
    lock.current=true;setBusy(true);setMessage('');
    try{await action();}catch(e){setMessage(e instanceof Error?e.message:'操作失败，请重试。');}
    finally{lock.current=false;setBusy(false);setLoading(null);}
  }
  async function enter(create:boolean,claim?:string){
    if(create&&!claim)throw Error('请回到学校首页，再点一次书签。');
    const code=create?(sessionStorage.getItem('reading-pending-key')||newKey()):key.trim().toLowerCase();
    if(create){sessionStorage.setItem('reading-pending-key',code);}
    setLoading({label:create?'正在创建账号':'正在核对恢复密钥',done:0});
    let signed;
    if(create){
      try{signed=await login(code,true,claim);}catch(original){try{signed=await login(code);}catch{throw original;}}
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
    if(create){setAccepted(false);setAuth(signed);setKey('');return;}
    setLoading({label:'正在检查账号',done:0});
    const hasAgreed=await hasConsent(signed.user.id);
    setAccepted(hasAgreed);setAuth(signed);setKey('');
    if(hasAgreed&&!pairing)await openReview(signed.user.id);
  }
  async function terms(){
    if(!agree||!auth)return;
    try{await rest('reading_consents',{user_id:auth.user.id,version:TERMS});}catch(e){
      if(!(await rest('reading_consents?select=version&version=eq.'+TERMS)).length)throw e;
    }
    setAccepted(true);
    if((firstImport.current||issued)&&batch.length)await upload(auth.user.id);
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
    const savedClaim=sessionStorage.getItem(claimKey);
    if(staged&&savedClaim)return savedClaim;
    if(!preview)throw Error('请回到学校首页，再点一次书签。');
    const claim=savedClaim||crypto.randomUUID();
    sessionStorage.setItem(claimKey,claim);
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(claim));
    const claimHash=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
    setWriting(true);
    try{
      await send(preview,'reading-staged',{type:'reading-stage',claimHash});
      sessionStorage.setItem('reading-staged','yes');
      sessionStorage.setItem('reading-staged-hash',preview.hash);
      setStaged(true);
      return claim;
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
  async function openReview(owner:string){
    const bytes=sessionStorage.getItem('reading-material:'+owner);
    if(!bytes){logout();throw Error('请重新输入恢复密钥。');}
    setLoading({label:'正在读取题库和作答记录',done:0,total:4});
    const identity=deriveSyncIdentity(new Uint8Array(JSON.parse(bytes)));
    let reading=true;
    const [{library,unmatched},syncIdentity]=await Promise.all([
      loadLibrary(owner,()=>{if(reading)setLoading(current=>current&&{...current,done:current.done+1});}),
      identity
    ]).finally(()=>{reading=false;});
    if(!library.questions.length)throw Error(unmatched?'报告已保存，题库暂未收录这些题目。':'还没有导入报告。请在学校首页点采集书签。');
    setLoading({label:'正在打开复习',done:4,total:4});
    initializeLibrary(library);
    if(unmatched)setMessage('还有 '+unmatched+' 道题已保存，等待题库收录。');
    setIdentity(syncIdentity);
  }
  function logout(){
    if(auth)sessionStorage.removeItem('reading-material:'+auth.user.id);
    sessionStorage.removeItem('reading-staged');sessionStorage.removeItem('reading-staged-hash');sessionStorage.removeItem(claimKey);setStaged(false);signOut();setAuth(null);setIdentity(null);setKey('');setIssued('');setAgree(false);setAccepted(false);setMessage('');setFinished(pairing);setImported(null);setProgress(0);completed.current.clear();firstImport.current=false;
  }
  if(auth&&identity)return <><ReviewApp accountId={auth.user.id} syncIdentity={identity} recoveryKey={issued} bookmarkHref={bookmark} lock={logout}/>{message&&<aside className="member-notice" role="status">{message}<button onClick={()=>setMessage('')}>关闭</button></aside>}</>;
  const waiting=pairing&&!preview&&!finished&&!staged&&!message;
  const showGuide=!pairing&&!preview&&!staged&&!finished&&!issued&&(!auth||accepted);
  const title=imported!==null?'导入完成':pairing?'导入阅读报告':'阅读错题本';
  const questionCount=batch.reduce((total,item)=>total+item.count,0);
  const importSummary=<p className="import-summary"><span>已从学校读取 <strong>{batch.length} 份阅读报告</strong>，共 <strong>{questionCount} 道题</strong>。</span></p>;
  const chooseAccount=!auth&&(!!preview||staged);
  const showLogin=!auth&&!waiting&&(!chooseAccount||mode==='existing');
  return <main className="member">
    {!pairing&&<header className="member-header"><a className="unlock-back" href="/"><ArrowLeft size={15}/>网站首页</a></header>}
    <div className={'member-layout'+(showGuide?'':' member-layout--single')}>
      <section className="member-panel" aria-labelledby="member-title">
        <span className="unlock-icon"><BookOpen aria-hidden size={27} strokeWidth={1.4}/></span>
        <h1 id="member-title">{title}</h1>
        {waiting&&<ProgressLine label="正在读取学校报告，请保持两个页面打开" done={0}/>}
        {imported!==null&&<p className="import-summary" role="status"><Check size={16}/>已保存 {imported} 道题的答题记录</p>}
        {chooseAccount&&<>
          {preview&&importSummary}
          <div className="member-modes" role="group" aria-label="选择错题本">
            <button aria-pressed={mode==='new'} disabled={busy} onClick={()=>{setMode('new');setMessage('');}}>第一次使用</button>
            <button aria-pressed={mode==='existing'} disabled={busy} onClick={()=>{setMode('existing');setMessage('');}}>已有错题本</button>
          </div>
        </>}
        {chooseAccount&&mode==='new'&&<div className="member-step member-card">
          <p>创建错题本后，请保存拿到的恢复密钥，下次用它登录。同意使用协议后，就会导入这批报告。</p>
          <button className="button primary" disabled={busy} onClick={()=>void run(async()=>{
            setLoading({label:'正在暂存首份报告',done:0});
            await enter(true,await stage());
          })}>创建错题本<ArrowRight size={15}/></button>
        </div>}
        {showLogin&&<div className={'member-step member-login'+(chooseAccount?' member-card':'')}>
          <p id="member-login-help">{chooseAccount?'输入你第一次使用错题本时保存的恢复密钥。登录后，再确认导入。':'用第一次使用时保存的恢复密钥，打开你的错题本。'}</p>
          <form onSubmit={e=>{e.preventDefault();void run(()=>enter(false));}}>
            <label htmlFor="restore">错题本恢复密钥</label>
            <input id="restore" type="password" aria-describedby="member-login-help" placeholder="xxxxx-xxxxx-xxxxx-xxxxx" autoComplete="current-password" autoCapitalize="none" spellCheck={false} required value={key} disabled={busy} onChange={e=>setKey(e.target.value)}/>
            <button className="button primary" disabled={!key.trim()||busy||writing}>{chooseAccount?'登录并继续':'用密钥登录'}<ArrowRight size={15}/></button>
          </form>
        </div>}
        {issued&&<section className="member-step member-card member-recovery">
          <h2>恢复密钥</h2>
          <p>把它存到你能找回的地方。换浏览器或设备时，用这串密钥登录。</p>
          <RecoveryKey value={issued}/>
        </section>}
        {auth&&accepted===null&&!message&&<ProgressLine label="正在检查账号" done={0}/>}
        {auth&&accepted===null&&message&&<button className="button" disabled={busy} onClick={()=>void run(async()=>setAccepted(await hasConsent(auth.user.id)))}>重新检查账号</button>}
        {auth&&accepted===false&&<section className="member-step member-card">
          <div className="member-step-title"><h2>使用协议</h2><span className="terms-version">{TERMS}</span></div>
          <p>我仅导入本人有权查看的报告，限个人学习使用，尊重学校及题目权利人的使用要求。题号、版本、作答、判分和复习进度将保存至 Supabase，学校登录凭据留在学校站点。</p>
          <p>解析供复习参考，成绩与判分以学校记录为准。我会保管恢复密钥并备份重要笔记。服务可能中断，运营者依法承担其应承担的责任。</p>
          <label className="check"><input type="checkbox" checked={agree} onChange={e=>setAgree(e.target.checked)}/>我已阅读并同意本版协议</label>
          <button className="button primary" disabled={!agree||busy} onClick={()=>void run(terms)}>{batch.length?'同意协议并导入':'同意并继续'}<ArrowRight size={15}/></button>
        </section>}
        {auth&&accepted&&!waiting&&<div className="member-step">
          {preview&&(progress||writing?<ProgressLine label={`已导入 ${progress} / ${batch.length} 份报告`} done={progress} total={batch.length}/>:importSummary)}
          {preview?<button className="button primary" disabled={busy||writing} onClick={()=>void run(()=>upload(auth.user.id))}>{writing?'正在导入…':progress?'继续导入':'导入到我的错题本'}<ArrowRight size={15}/></button>:
            <button className="button primary" disabled={busy} onClick={()=>void run(()=>openReview(auth.user.id))}>进入我的复习<ArrowRight size={15}/></button>}
        </div>}
        {loading&&<ProgressLine {...loading}/>}
        {message&&<p role="status" className="member-message">{message}</p>}
      </section>
      {showGuide&&<BookmarkGuide href={bookmark}/>}
    </div>
  </main>;
}
if(import.meta.env.PROD&&'serviceWorker' in navigator)void navigator.serviceWorker.register('/reading/sw.js',{scope:'/reading/'}).catch(()=>{});
createRoot(document.getElementById('root')!).render(<Gate/>);
