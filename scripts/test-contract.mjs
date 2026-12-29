import {mkdtempSync,mkdirSync,readFileSync,readdirSync,writeFileSync,rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import process from 'node:process';
import console from 'node:console';
mkdirSync('.local',{recursive:true});
const directory=mkdtempSync('.local/openapi-');
const test=spawnSync(process.execPath,['node_modules/vitest/vitest.mjs','run','--coverage'],{stdio:'inherit',env:{...process.env,RUN_DB_TESTS:'1',OPENAPI_REPORT_DIR:directory}});
const reports=readdirSync(directory).filter(v=>v.endsWith('.json')).map(v=>JSON.parse(readFileSync(directory+'/'+v,'utf8')));
const coverage={},failures=reports.flatMap(r=>r.failures);
for(const r of reports)for(const [key,statuses] of Object.entries(r.coverage))for(const [status,n] of Object.entries(statuses)){
 coverage[key]??={};coverage[key][status]=(coverage[key][status]??0)+n;
}
const sources=JSON.parse(readFileSync('test/contracts/sources.json','utf8'));
const documents=sources.map(s=>JSON.parse(readFileSync('test/contracts/'+s.file,'utf8')));
const operations=documents.flatMap(d=>Object.entries(d.paths).flatMap(([path,item])=>Object.keys(item).filter(m=>['get','post','patch','delete','put'].includes(m)).map(m=>m.toUpperCase()+' /api/v1'+path)));
for(const key of operations){
 const statuses=Object.keys(coverage[key]??{}).map(Number);
 if(!statuses.some(s=>s>=200&&s<300))failures.push(key+' has no validated success');
 if(!statuses.some(s=>s>=400))failures.push(key+' has no validated error');
}
if(operations.length!==31)failures.push('Expected the 31 approved operations; review changes explicitly');
if(process.env.RUN_DB_TESTS==='0')failures.push('Database tests cannot be disabled');
const hashes=sources.map(s=>({file:s.file,sha256:createHash('sha256').update(readFileSync('test/contracts/'+s.file)).digest('hex')}));
const result={status:test.status===0&&failures.length===0?'passed':'failed',commit:process.env.GITHUB_SHA??null,runId:process.env.GITHUB_RUN_ID??null,operations:operations.length,schemas:documents.reduce((n,d)=>n+Object.keys(d.components.schemas).length,0),coverage,failures:[...new Set(failures)],contracts:hashes,scope:'in-process HTTP and disposable MariaDB; not live homologation/production; unobserved response statuses are not certified'};
mkdirSync('coverage',{recursive:true});writeFileSync('coverage/openapi.json',JSON.stringify(result,null,2)+'\n');
rmSync(directory,{recursive:true});
console.log(JSON.stringify({status:result.status,operations:result.operations,schemas:result.schemas,failures:result.failures},null,2));
process.exit(result.status==='passed'?0:1);
