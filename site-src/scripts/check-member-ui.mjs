import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';
import {JSDOM} from 'jsdom';
const root=fileURLToPath(new URL('../',import.meta.url));
const ref='mockproject';
process.env.VITE_SUPABASE_URL='https://'+ref+'.supabase.co';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY='sb_publishable_ui_fixture';
const out=await build({root,logLevel:'silent',build:{write:false}});
const chunk=out.output.find(c=>c.type==='chunk'&&c.name==='reading');
const origin='https://tsinglantssa-stu.1course.cn';
const dom=new JSDOM('<!doctype html><div id="root"></div>',{url:'https://example.github.io/reading/?collect=1',runScripts:'outside-only'});
const w=dom.window;
Object.defineProperty(w,'crypto',{value:webcrypto});
Object.assign(w,{TextEncoder,TextDecoder,AbortSignal,fetch:async()=>{throw Error('Unexpected request');}});
const posted=[];
w.opener={closed:false,postMessage:(data,target)=>{assert.equal(target,origin);posted.push(data);}};
let agreed=false,registered=false;
const signup=[];
const secondHash='b'.repeat(64);
const tickets=[];
w.fetch=async(input,opts)=>{
  const path=new URL(input).pathname;
  if(path.endsWith('/signup')){
    assert.equal(opts.headers.apikey,process.env.VITE_SUPABASE_PUBLISHABLE_KEY);
    assert.equal(opts.headers.Authorization,undefined);
    const registration=JSON.parse(opts.body);
    assert.match(registration.data.reading_claim,/^[a-f0-9-]{36}$/);
    assert.match(registration.password,/^\w{5}(-\w{5}){3}$/);
    signup.push(registration);registered=true;
    return Response.json({access_token:'test',refresh_token:'test',expires_in:3600,user:{id:'user-a'}});
  }
  if(path.endsWith('/reading_consents')){
    assert(registered);
    assert.equal(opts.headers.Authorization,'Bearer test');
    if(opts.method==='POST'){agreed=true;return new Response(null,{status:201});}
    return Response.json(agreed?[{version:'2026-12-02'}]:[]);
  }
  if(path.endsWith('/reading_ticket')){
    assert(agreed);
    const claim=JSON.parse(opts.body);
    tickets.push(claim.body_hash);
    assert.equal(claim.body_hash,secondHash);
    return Response.json('fixture-ticket');
  }
  throw Error('Unexpected request '+path);
};
const tick=()=>new Promise(r=>setTimeout(r,15));
async function until(f){for(let i=0;i<80;i++){if(f())return;await tick();}assert.fail('Timed out waiting for UI: '+[...w.document.querySelectorAll('[role=status],button')].map(el=>el.textContent).join(' / '));}
const button=label=>[...w.document.querySelectorAll('button')].find(b=>b.textContent.trim()===label);
const message=data=>w.dispatchEvent(new w.MessageEvent('message',{data,origin,source:w.opener}));
const landing=new JSDOM('<!doctype html><div id="root"></div>',{url:'https://example.github.io/reading/',runScripts:'outside-only'});
landing.window.eval(chunk.code);
await until(()=>landing.window.document.querySelector('.bookmark')?.getAttribute('href'));
const anchor=landing.window.document.querySelector('.bookmark');
assert(anchor.href.startsWith('javascript:'));
assert.doesNotThrow(()=>new Function(decodeURIComponent(anchor.getAttribute('href').slice(11))));
assert.equal(landing.window.document.querySelectorAll('.guide-steps li').length,3);
anchor.click();
await until(()=>landing.window.document.querySelector('.guide-hint'));
assert.equal(landing.window.location.pathname,'/reading/');
landing.window.close();
w.eval(chunk.code);
await until(()=>posted.some(p=>p.type==='reading-ready'));
assert(!button('领取账号和恢复密钥'));
const hash='a'.repeat(64);
message({type:'reading-preview',reports:[{hash,count:3,report:17},{hash:secondHash,count:6,report:19}]});
await until(()=>button('同意暂存并首次导入'));
assert(w.document.body.textContent.includes('2 份报告、9 道题'));
button('同意暂存并首次导入').click();
await until(()=>posted.some(p=>p.type==='reading-stage'));
assert.equal(signup.length,0);
message({type:'reading-staged',hash,count:3});
await until(()=>button('领取账号和恢复密钥'));
button('领取账号和恢复密钥').click();
await until(()=>button('同意并继续'));
assert(button('同意并继续').disabled);
assert.equal(w.document.querySelector('code').textContent,signup[0].password);
button('我已保存密钥').click();
w.document.querySelector('input[type=checkbox]').click();
await until(()=>!button('同意并继续').disabled);
button('同意并继续').click();
await until(()=>posted.some(p=>p.type==='reading-permit'&&p.hash===secondHash));
message({type:'reading-error',hash:secondHash,message:'批量写入暂时失败，请重试。'});
await until(()=>button('继续导入')&&!button('继续导入').disabled);
assert(w.document.body.textContent.includes('已导入 1 / 2 份报告'));
button('继续导入').click();
await until(()=>posted.filter(p=>p.type==='reading-permit').length===2);
message({type:'reading-done',hash:secondHash,count:6});
await until(()=>button('进入我的复习'));
assert.deepEqual(tickets,[secondHash,secondHash]);
assert(w.document.body.textContent.includes('已导入 9 道题'));
assert(agreed);
button('退出账号').click();
await until(()=>!w.sessionStorage.getItem('reading-supabase-session'));
assert(!w.document.querySelector('code'));
dom.window.close();
console.log('Production entry passed drag link, preview, first direct-write acknowledgement, signup, key, consent, logout. HTTP simulated.');
