import {validPublicConfig} from './src/lib/public-config';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('.', import.meta.url));
export default defineConfig(({mode})=>{
  const env={...loadEnv(mode,root,'VITE_'),...process.env};
  const project=env.VITE_SUPABASE_URL?.replace(/\/$/,'');
  const key=env.VITE_SUPABASE_PUBLISHABLE_KEY||env.VITE_SUPABASE_ANON_KEY;
  if((project||key)&&!validPublicConfig(project||'',key||''))throw Error('请配置 HTTPS 项目地址和浏览器公开密钥。');
  return {root,base:'/',plugins:[react()],build:{rollupOptions:{input:{
    home:fileURLToPath(new URL('./index.html',import.meta.url)),reading:fileURLToPath(new URL('./reading/index.html',import.meta.url))
  }}}};
});
