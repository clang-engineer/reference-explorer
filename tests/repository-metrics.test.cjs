const { test } = require('node:test');
const assert = require('node:assert/strict');

test('snapshot matching and popularity exceptions', async () => {
 const { attachRepositoryMetrics, visibleByPopularity, compactStars, dateLabel } = await import('../src/core/repository-metrics.js');
 const tools = new Map(['small','big','unknown','documented','linked'].map(id=>[id,{id,official:[{url:'https://github.com/owner/'+id}],custom:id==='documented'?[{}]:[]}]));
 const model={tools,edges:[{category:'cli',from:'linked',to:'big'}]};
 attachRepositoryMetrics(model,{categories:[{source:'github',items:['small','big','documented','linked'].map(id=>({id:'owner/'+id,stars:id==='big'?1000:99,pushedAt:'2026-11-30T00:00:00Z'}))}]});
 const p={defaultMinStars:1000,categories:{plugins:100,xxh:0}};
 assert.equal(visibleByPopularity(model,'small','cli',p),false);
 assert.equal(visibleByPopularity(model,'small','cli',p,true),true);
 assert.equal(visibleByPopularity(model,'small','xxh',p),true);
 for(const id of ['big','unknown','documented','linked']) assert.equal(visibleByPopularity(model,id,'cli',p),true);
 assert.equal(compactStars(1250),'1.3k');
 assert.equal(dateLabel(tools.get('big').repositoryMetrics.pushedAt),'2026-11-30');
});
