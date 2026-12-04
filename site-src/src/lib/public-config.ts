export function validPublicConfig(project:string,key:string){
  try {
    const u=new URL(project);
    if(u.protocol!=='https:'||u.origin!==project||!u.hostname.endsWith('.supabase.co'))return false;
    if(/^sb_publishable_[A-Za-z0-9_-]+$/.test(key))return true;
    const parts=key.split('.');
    if(parts.length!==3)return false;
    const payload=JSON.parse(atob(parts[1].replace(/-/g,'+').replace(/_/g,'/')));
    return payload.role==='anon'&&payload.ref===u.hostname.split('.')[0];
  }catch{return false;}
}
