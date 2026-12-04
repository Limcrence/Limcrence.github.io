import {useState} from 'react';
import {Copy,Check} from 'lucide-react';

export function RecoveryKey({value}:{value:string}){
  const [visible,setVisible]=useState(false);
  const [status,setStatus]=useState<'idle'|'copied'|'manual'>('idle');
  async function copy(){
    try{
      await navigator.clipboard.writeText(value);
      setStatus('copied');
    }catch{
      setVisible(true);
      setStatus('manual');
    }
  }
  return <div className="recovery-key">
    <code className="member-key" aria-label={visible?undefined:'恢复密钥已隐藏'}>{visible?value:'•••••-•••••-•••••-•••••'}</code>
    <div className="member-actions">
      <button className="button" onClick={()=>void copy()}>{status==='copied'?<Check size={15}/>:<Copy size={15}/>}复制密钥</button>
      <button className="member-quiet" onClick={()=>setVisible(current=>!current)}>{visible?'隐藏密钥':'显示密钥'}</button>
      {status==='copied'&&<span role="status" className="member-copied">已复制</span>}
    </div>
    {status==='manual'&&visible&&<p role="status">无法自动复制，请选中密钥手动复制。</p>}
  </div>;
}
