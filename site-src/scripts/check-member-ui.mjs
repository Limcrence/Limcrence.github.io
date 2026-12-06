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
const dom=new JSDOM('<!doctype html><div id="root"></div>',{url:'https://example.github.io/reading/?collect=1',runScripts:'outside-only',pretendToBeVisual:true});
const w=dom.window;
Object.defineProperty(w,'crypto',{value:webcrypto});
let copied='';
Object.defineProperty(w.navigator,'clipboard',{value:{writeText:async text=>{copied=text;}}});
Object.assign(w.HTMLDialogElement.prototype,{
  showModal(){this.open=true;},
  close(){this.open=false;this.dispatchEvent(new w.Event('close'));}
});
Object.assign(w,{scrollTo:()=>{}});
Object.assign(w,{TextEncoder,TextDecoder,AbortSignal,fetch:async()=>{throw Error('Unexpected request');}});
const posted=[];
w.opener={closed:false,postMessage:(data,target)=>{assert.equal(target,origin);posted.push(data);}};
let agreed=false,registered=false;
const signup=[];
const secondHash='b'.repeat(64);
const tickets=[];
const mockBank=[2,10,11].map(week=>({question_id:week,version:1,content:{
  source_type:'周测',source_name:'雅思阅读周测 '+week,assignment_group:'',passage_code:`Week ${week} P1`,
  passage_title:'Test passage '+week,article_id:'article-'+week,question_number:'1',original_number:'1',
  question_type:'选择题',question:'Fixture question',full_context:'',options:{A:'First',B:'Second'},
  correct_answer_raw:['A'],correct_answer:'A',points:1,group_id:week,image_urls:[]
}}));
let unblockBank;
const bankGate=new Promise(resolve=>{unblockBank=resolve;});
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
  if(path.endsWith('/token')){
    assert.equal(new URL(input).searchParams.get('grant_type'),'password');
    assert.equal(JSON.parse(opts.body).password,signup[0].password);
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
  if(path.endsWith('/reading_answers'))return Response.json(mockBank.map(q=>({report_id:q.question_id,question_id:q.question_id,version:1,answer:['B'],score:0,status:'答错',imported_at:'2026-12-04T00:00:00Z'})));
  if(path.endsWith('/reading_questions')){await bankGate;return Response.json(mockBank);}
  if(path.endsWith('/reading_articles'))return Response.json(mockBank.map(q=>({content:{id:q.content.article_id,title:q.content.passage_title,paragraphs:[{label:'A',text:'Fixture paragraph.'}]}})));
  if(path.endsWith('/reading_progress'))return Response.json([]);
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
await until(()=>button('创建错题本'));
assert(w.document.body.textContent.includes('已从学校读取 2 份阅读报告，共 9 道题。'));
assert(!w.document.getElementById('restore'));
button('已有错题本').click();
await until(()=>w.document.getElementById('restore')&&button('登录并继续')?.disabled);
assert.match(w.document.querySelector('#member-login-help').textContent,/登录后，再确认导入/);
button('第一次使用').click();
await until(()=>button('创建错题本'));
button('创建错题本').click();
await until(()=>posted.some(p=>p.type==='reading-stage'));
assert.equal(signup.length,0);
message({type:'reading-staged',hash,count:3});
await until(()=>button('同意协议并导入'));
assert(button('同意协议并导入').disabled);
assert(!w.document.body.textContent.includes(signup[0].password));
const sessionBeforeCopy=w.sessionStorage.getItem('reading-supabase-session');
button('复制密钥').click();
await until(()=>w.document.body.textContent.includes('已复制'));
assert.equal(copied,signup[0].password);
assert.equal(w.sessionStorage.getItem('reading-supabase-session'),sessionBeforeCopy);
assert(button('同意协议并导入').disabled);
assert.equal(w.location.search,'?collect=1');
assert(!button('退出登录'));
w.document.querySelector('input[type=checkbox]').click();
await until(()=>!button('同意协议并导入').disabled);
button('同意协议并导入').click();
await until(()=>posted.some(p=>p.type==='reading-permit'&&p.hash===secondHash));
message({type:'reading-error',hash:secondHash,message:'批量写入暂时失败，请重试。'});
await until(()=>button('继续导入')&&!button('继续导入').disabled);
assert(w.document.body.textContent.includes('已导入 1 / 2 份报告'));
button('继续导入').click();
await until(()=>posted.filter(p=>p.type==='reading-permit').length===2);
message({type:'reading-done',hash:secondHash,count:6});
await until(()=>button('进入我的复习'));
assert.deepEqual(tickets,[secondHash,secondHash]);
assert(w.document.body.textContent.includes('已保存 9 道题的答题记录'));
assert(agreed);
button('进入我的复习').click();
await until(()=>w.document.querySelector('progress')?.value===2);
assert.equal(w.document.querySelector('progress').max,4);
unblockBank();
await until(()=>button('选题'));
button('选题').click();
await until(()=>w.document.querySelectorAll('.exercise-row').length===3);
assert.deepEqual([...w.document.querySelectorAll('.exercise-info strong')].map(el=>el.textContent),['Test passage 11','Test passage 10','Test passage 2']);
w.document.querySelector('.library-update').click();
await until(()=>w.document.querySelector('.records-dialog[open]'));
const recordsDialog=w.document.querySelector('.records-dialog');
assert.equal(recordsDialog.querySelector('a.button').href,origin+'/home');
assert.equal(recordsDialog.querySelector('a.button').target,'_blank');
assert(recordsDialog.textContent.includes('已有错题本'));
assert(recordsDialog.textContent.includes('导入到我的错题本'));
recordsDialog.querySelector('.records-guide').open=true;
const installBookmark=recordsDialog.querySelector('.bookmark');
assert(installBookmark.getAttribute('href').startsWith('javascript:'));
const postedBeforeInstall=posted.length;
installBookmark.click();
await until(()=>recordsDialog.querySelector('.guide-hint'));
assert.equal(posted.length,postedBeforeInstall);
recordsDialog.querySelector('button[aria-label="关闭更新答题记录窗口"]').click();
await until(()=>!recordsDialog.open);
assert.equal(w.document.querySelectorAll('.exercise-row').length,3);
w.document.querySelector('.tools-menu summary').click();
w.document.querySelector('.tools-menu button[aria-haspopup="dialog"]').click();
await until(()=>recordsDialog.open);
assert(!w.document.querySelector('.tools-menu').open);
recordsDialog.close();
button('我的账号').click();
await until(()=>w.document.querySelector('.account-dialog[open]'));
assert.equal(w.location.pathname,'/reading/');
w.document.querySelector('[aria-label="关闭账号窗口"]').click();
await until(()=>!w.document.querySelector('.account-dialog[open]'));
assert.equal(w.document.querySelectorAll('.exercise-row').length,3);
button('我的账号').click();
await until(()=>w.document.querySelector('.account-dialog[open]'));
button('退出登录').click();
await until(()=>!w.sessionStorage.getItem('reading-supabase-session'));
assert(!w.document.querySelector('code'));

const returnVisit=new JSDOM('<!doctype html><div id="root"></div>',{url:'https://example.github.io/reading/',runScripts:'outside-only'});
const returning=returnVisit.window;
Object.defineProperty(returning,'crypto',{value:webcrypto});
Object.assign(returning,{TextEncoder,TextDecoder,AbortSignal,fetch:w.fetch});
returning.eval(chunk.code);
await until(()=>returning.document.getElementById('restore'));
const input=returning.document.getElementById('restore');
Object.getOwnPropertyDescriptor(returning.HTMLInputElement.prototype,'value').set.call(input,signup[0].password);
input.dispatchEvent(new returning.Event('input',{bubbles:true}));
await until(()=>!returning.document.querySelector('.member-login button').disabled);
returning.document.querySelector('.member-login button').click();
await until(()=>returning.document.querySelector('.app-shell'));
assert.equal(returning.location.pathname,'/reading/');
returnVisit.window.close();

const repeatImport=new JSDOM('<!doctype html><div id="root"></div>',{url:'https://example.github.io/reading/?collect=1',runScripts:'outside-only'});
const repeat=repeatImport.window;
const repeatMessages=[];
Object.defineProperty(repeat,'crypto',{value:webcrypto});
Object.assign(repeat,{TextEncoder,TextDecoder,AbortSignal,fetch:w.fetch});
repeat.opener={closed:false,postMessage:(data,target)=>{assert.equal(target,origin);repeatMessages.push(data);}};
const repeatButton=label=>[...repeat.document.querySelectorAll('button')].find(b=>b.textContent.trim()===label);
repeat.eval(chunk.code);
await until(()=>repeatMessages.some(p=>p.type==='reading-ready'));
repeat.dispatchEvent(new repeat.MessageEvent('message',{data:{type:'reading-preview',reports:[{hash:secondHash,count:6,report:19}]},origin,source:repeat.opener}));
await until(()=>repeatButton('已有错题本'));
repeatButton('已有错题本').click();
await until(()=>repeat.document.getElementById('restore'));
const repeatKey=repeat.document.getElementById('restore');
Object.getOwnPropertyDescriptor(repeat.HTMLInputElement.prototype,'value').set.call(repeatKey,signup[0].password);
repeatKey.dispatchEvent(new repeat.Event('input',{bubbles:true}));
await until(()=>!repeatButton('登录并继续').disabled);
repeatButton('登录并继续').click();
await until(()=>repeatButton('导入到我的错题本'));
assert(!repeatMessages.some(p=>p.type==='reading-permit'));
repeatButton('导入到我的错题本').click();
await until(()=>repeatMessages.some(p=>p.type==='reading-permit'&&p.hash===secondHash));
repeat.dispatchEvent(new repeat.MessageEvent('message',{data:{type:'reading-done',hash:secondHash,count:6},origin,source:repeat.opener}));
await until(()=>repeatButton('进入我的复习'));
assert(repeat.document.body.textContent.includes('已保存 6 道题的答题记录'));
repeatImport.window.close();
dom.window.close();
console.log('Passed first and repeat import, consent, retry, load progress, descending weeks, answer update shortcuts, account dialog, and direct return login. HTTP simulated.');
