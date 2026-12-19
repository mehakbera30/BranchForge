// Run from the test repository. Push only the named benchmark branch.
import { pushRemote } from './packages/core/index.js';
if (process.argv[2] !== 'performance-test') {
  throw new Error('Pass performance-test to push the benchmark branch to origin.');
}
const result = await pushRemote(process.cwd(),'origin','performance-test',{
  async fetchImpl(url,options) {
    const start=performance.now();
    const response=await fetch(url,options);
    console.log(new URL(url).pathname.split('/sync/').pop(),response.status,
      Math.round(performance.now()-start)+' ms',response.headers.get('server-timing')||'');
    return response;
  }
});
console.log('Objects:',result.objectsTransferred,'Total:',result.durationMs,'ms');
