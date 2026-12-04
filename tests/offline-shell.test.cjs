const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

test('offline shell covers desktop and phone assets and excludes API traffic',async()=>{
  const handlers={}, entries=new Map(), scope='https://example.invalid/spielvault/';
  const cache={
    async addAll(reqs){
      for (const request of reqs) {
        const asset=request.url.slice(scope.length);
        entries.set(request.url,fs.readFileSync(asset));
      }
    },
    match: url=>entries.get(url)
  };
  const ctx={
    self:{registration:{scope},addEventListener:(type,cb)=>handlers[type]=cb,clients:{claim:async()=>{}},skipWaiting:async()=>{}},
    caches:{open:async()=>cache,keys:async()=>[]},URL,Request,
    fetch:()=>{throw Error('The shell should work offline');}
  };
  vm.runInNewContext(fs.readFileSync('sw.js','utf8'),ctx);
  let task; handlers.install({waitUntil:p=>task=p}); await task;
  for (const page of ['index.html','capture.html']) {
    const html=entries.get(scope+page).toString();
    for (const match of html.matchAll(/<(?:script|link)\b[^>]*(?:src|href)="([^"]+)"/g)) {
      assert.ok(entries.has(scope+match[1]),'Shell omits '+match[1]);
    }
  }
  assert.ok(entries.has(scope+'vendor/heic-decoder.js'));
  let result; handlers.fetch({request:new Request(scope),respondWith:p=>result=p});
  assert.ok((await result).equals(entries.get(scope+'index.html')));
  handlers.fetch({request:new Request('https://api.github.com/repos/test/example'),respondWith:()=>assert.fail('Unexpected API interception')});
});
