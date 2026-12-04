import {validPublicConfig} from './public-config';
export const SCHOOL = 'https://tsinglantssa-stu.1course.cn';
export const TERMS = '2026-12-02';
export const url = String(import.meta.env.VITE_SUPABASE_URL || '').replace(/\/$/,'');
export const anon = String(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY || '');
export const configured=validPublicConfig(url,anon);
export type Auth={access_token:string;refresh_token:string;expires_at:number;user:{id:string}};
const sessionKey='reading-supabase-session';
export function session():Auth|null {return JSON.parse(sessionStorage.getItem(sessionKey)||'null');}
export function signOut(){sessionStorage.removeItem(sessionKey);sessionStorage.removeItem('reading-pending-key');}
const alphabet='0123456789abcdefghjkmnpqrstvwxyz';
export function newKey(){return Array.from(crypto.getRandomValues(new Uint8Array(20)),b=>alphabet[b&31]).join('').match(/.{5}/g)!.join('-');}
async function credentials(key:string){
  const v=key.trim().toLowerCase();
  if(!/^[0-9a-hjkmnp-tv-z]{5}(-[0-9a-hjkmnp-tv-z]{5}){3}$/.test(v))throw Error('请输入四组、每组五位的恢复密钥。');
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('reading-account-v1/'+v));
  const id=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
  return {email:id+'@reading.invalid',password:v};
}
async function api(path:string,method:string,body?:unknown,token?:string){
  if(!configured) throw Error('暂时无法连接错题本，请稍后再试。');
  let res:Response;
  try{
    res=await fetch(url+path,{method,headers:{apikey:anon,...(token?{Authorization:'Bearer '+token}:{}),'Content-Type':'application/json'},cache:'no-store',credentials:'omit',redirect:'error',body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
  }catch{throw Error('暂时无法连接错题本，请检查网络后重试。');}
  const data=await res.text();
  if(!res.ok){let reason='';let code='';try{const e=JSON.parse(data);reason=e.message||e.msg||e.error_description||'';code=e.error_code||e.code||'';}catch{}
    if(code==='invalid_credentials')throw Error('恢复密钥不正确，请核对后再试。');
    if(res.status===429)throw Error('尝试次数过多，请稍后再试。');
    if(path.startsWith('/auth/'))throw Error('暂时无法登录，请稍后再试。');
    if(res.status>=500)throw Error('暂时无法连接错题本，请稍后再试。');
    throw Error(String(reason||'暂时无法完成操作，请稍后再试。'));}
  return data?JSON.parse(data):null;
}
function remember(data:Auth & {expires_in?:number}){
  if(!data.access_token||!data.user?.id)throw Error('暂时无法领取账号，请稍后再试。');
  data.expires_at ||= Math.floor(Date.now()/1000)+(data.expires_in||3600);
  sessionStorage.setItem(sessionKey,JSON.stringify(data));return data;
}
export async function login(key:string,create=false,claim?:string){
  const args=await credentials(key);
  return remember(await api(create?'/auth/v1/signup':'/auth/v1/token?grant_type=password','POST',create?{...args,data:{reading_claim:claim}}:args));
}
let refreshing:Promise<Auth>|undefined;
async function active(){
  const current=session();
  if(!current)throw Error('请先使用恢复密钥登录。');
  if(current.expires_at*1000>Date.now()+60000)return current;
  refreshing??=api('/auth/v1/token?grant_type=refresh_token','POST',{refresh_token:current.refresh_token}).then(data=>{
    if(session()?.refresh_token!==current.refresh_token)throw Error('账号已切换，请重试。');
    return remember(data);
  }).finally(()=>{refreshing=undefined;});
  return refreshing;
}
export async function rest(path:string,body?:unknown,owner?:string){
  const auth=await active();
  if(owner&&auth.user.id!==owner)throw Error('账号已切换，请重新打开复习。');
  return api('/rest/v1/'+path,body===undefined?'GET':'POST',body,auth.access_token);
}
export async function pages<T>(path:string,owner:string){
  const rows:T[]=[];
  for(let offset=0;;offset+=200){
    const part:T[]=await rest(path+'&limit=200&offset='+offset,undefined,owner);
    rows.push(...part);if(part.length<200)return rows;
  }
}
