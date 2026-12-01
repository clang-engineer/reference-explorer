const { test } = require('node:test');
const assert = require('node:assert/strict');
test('provider-neutral metadata, thresholds and exceptions', async () => {
 const { attachToolMetadata, visibleByPopularity, compactNumber, dateLabel } = await import('../src/core/repository-metrics.js');
 const tools = new Map(['small','big','unknown','documented','linked','plugin','owned'].map(id=>[id,{id,custom:id==='documented'?[{}]:[],hostsByCategory:id==='plugin'?{cli:['big']}:{} }]));
 const model={tools,edges:[{category:'cli',from:'linked',to:'big'}]};
 attachToolMetadata(model,Object.fromEntries(['small','big','documented','linked','plugin','owned'].map(id=>[id,{value:id==='big'?1000:id==='plugin'?100:99,source:'Other provider',url:'https://example.org/'+id,date:'2026-11-30T00:00:00Z',preserve:id==='owned'}])));
 const p={defaultMin:1000,pluginMin:100,categories:{xxh:0}};
 assert.equal(visibleByPopularity(model,'small','cli',p),false);
 assert.equal(visibleByPopularity(model,'small','cli',p,true),true);
 assert.equal(visibleByPopularity(model,'small','xxh',p),true);
 for(const id of ['big','unknown','documented','linked','plugin','owned']) assert.equal(visibleByPopularity(model,id,'cli',p),true);
 assert.equal(compactNumber(1250),'1.3k');
 assert.equal(dateLabel(tools.get('big').displayMetadata.date),'2026-11-30');
 assert.equal(tools.get('big').displayMetadata.source,'Other provider');
});
