import {rest,session} from './account';
import {CloudConflictError,type CloudAPI} from './cloud-api';
export function accountProgress():CloudAPI{
  const owner=session()?.user.id;
  return {
    async read(){
      const [row]=await rest('reading_progress?select=revision,snapshot&limit=1',undefined,owner);
      return row?{...row.snapshot,version:row.revision}:null;
    },
    async write({expectedVersion,mutationId,payload}){
      const updatedAt=Date.now();
      try{
        const version=await rest('rpc/reading_save',{expected:expectedVersion??0,value:{mutationId,payload,updatedAt}},owner);
        return {version,updatedAt};
      }catch(e){
        if(e instanceof Error&&e.message.includes('另一台设备'))throw new CloudConflictError();
        throw e;
      }
    }
  };
}
