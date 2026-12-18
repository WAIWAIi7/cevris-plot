import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {download} from '../scripts/download.mjs';

const direct = 'https://github.com/plot-org/plot/releases/download/v1.0.1/plot.zip';
const api = 'https://api.github.com/repos/plot-org/plot/releases';
const metadata = {tag_name:'v1.0.1',assets:[
  {id:10,name:'other.zip'},
  {id:42,name:'plot.zip',url:'https://wrong.example/file',digest:'sha256:ignored'},
]};
const binary = Buffer.from('real zip bytes');
const checksum = createHash('sha256').update(binary).digest('hex');

// Exercise real HTTP streams on loopback. Redirect handling, deadlines,
// API request headers, hashing and atomic replacement run unchanged.
async function fixture(t, respond) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cevris-download-'));
  const requests = [];
  const server = http.createServer((req, res) => respond(res, requests.length));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await fs.rm(root,{recursive:true,force:true});
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.mock.method(https, 'get', (url, options) => {
    requests.push({url:url.href,headers:options.headers});
    return http.get(`http://127.0.0.1:${server.address().port}`,{...options,agent:false});
  });
  const target = path.join(root,'plot.zip');
  const run = (options={}, url=direct) => download(url,target,{checksum,log:()=>{},retryMs:1,...options});
  return {target,root,requests,run};
}

for (const redirect of [false,true]) {
  test(`interrupted GitHub releases recover anonymously through the official API (${redirect?'302':'200'})`, async t => {
    const cdn = 'https://release-assets.githubusercontent.com/asset?signature=example';
    const {run,target,requests} = await fixture(t,(res,n) => {
      if(n===1) return res.socket.destroy();
      if(n===2) return res.end(JSON.stringify(metadata));
      if(n===3 && redirect) {res.writeHead(302,{Location:cdn});return res.end();}
      res.end(binary);
    });
    await run();
    assert.deepEqual(requests.map(item=>item.url), [direct,api+'/tags/v1.0.1',api+'/assets/42',...(redirect?[cdn]:[])]);
    assert.equal(requests[1].headers.Accept,'application/vnd.github+json');
    assert.equal(requests[2].headers.Accept,'application/octet-stream');
    assert(requests.every(item=>!Object.keys(item.headers).some(key=>/authorization|cookie/i.test(key))));
    assert.deepEqual(await fs.readFile(target),binary);
    assert.equal((await run()).cached,true);
    assert.equal(requests.length,redirect?4:3);
  });
}

test('a stalled initial response is bounded and API rate limiting leaves a direct retry', async t => {
  const {run,requests}=await fixture(t,(res,n)=>{
    if(n===1)return; // Connected but no response headers.
    if(n===2){res.writeHead(403);return res.end();}
    res.end(binary);
  });
  const logs=[];
  await run({headerTimeoutMs:500,timeoutMs:5000,log:s=>logs.push(s)});
  assert.match(logs[0],/Timed out waiting for a response from github\.com/);
  assert.deepEqual(requests.map(item=>item.url),[direct,api+'/tags/v1.0.1',direct]);
});

test('release API metadata cannot override pinned hashes, tag, asset name or HTTPS requirements', async t => {
  let scenario;
  const {run,target,root,requests}=await fixture(t,(res,n)=>{
    if(n===1){res.writeHead(502);return res.end();}
    if(n===2)return res.end(JSON.stringify(scenario.metadata??metadata));
    if(scenario.redirect){res.writeHead(302,{Location:scenario.redirect});return res.end();}
    res.end('corrupt');
  });
  await fs.writeFile(target,'last known good');
  for(scenario of [
    {error:/SHA-256/},
    {metadata:{...metadata,tag_name:'v2'},error:/requested release asset/},
    {metadata:{...metadata,assets:[metadata.assets[0]]},error:/requested release asset/},
    {redirect:'http://127.0.0.1:9999/asset',error:/downgrade/},
  ]){
    requests.length=0;
    await assert.rejects(run({attempts:2}),scenario.error);
    assert.equal(await fs.readFile(target,'utf8'),'last known good');
    assert.deepEqual(await fs.readdir(root),['plot.zip']);
  }
});

test('unpinned downloads and lookalike hosts never trigger release API lookup', async t => {
  const {run,requests}=await fixture(t,res=>{res.writeHead(404);res.end();});
  await assert.rejects(run({checksum:undefined}),/404/);
  await assert.rejects(run({},direct.replace('github.com','github.com.example')),/404/);
  assert.equal(requests.length,2);
});

test('an agent injecting bare Node on each run reuses private Node offline', {skip:process.platform!=='win32'}, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'cevris-reuse-node-'));
  t.after(() => fs.rm(root,{recursive:true,force:true}));
  const app = path.join(root,'portable app'), privateExe = path.join(app,'.runtime/node/node.exe');
  const bare = path.join(root,'node.exe');
  const write = async (name, contents) => {
    const file = path.join(app,name);
    await fs.mkdir(path.dirname(file), {recursive:true});
    await fs.writeFile(file,contents);
  };
  await fs.copyFile(process.execPath,bare);
  await write('.runtime/node/node_modules/npm/bin/npm-cli.js', 'throw Error("Unnecessary npm reinstall")');
  await fs.link(bare,privateExe);
  await write('.runtime/runtime.json',JSON.stringify({node:'.runtime/node/node.exe'}));
  await write('package.json','{"version":"1.0.0"}');
  await write('package-lock.json','{}');
  await write('.runtime/dependencies.json',JSON.stringify({lockHash:createHash('sha256').update('{}').digest('hex')}));
  for (const name of ['app.js','app.css','index.html']) await write('build/'+name,'/* prebuilt */');
  for (const name of ['install.ps1','install-common.ps1','download.ps1','runtime-manifest.json']) {
    await write('scripts/'+name,await fs.readFile(path.resolve('scripts',name)));
  }
  // Isolate the runtime selection and launch path from CRAN or an existing R installation.
  await write('scripts/check-dependencies.mjs','process.exit(0)');
  await write('scripts/setup-r.ps1',"$env:FIGURE_RSCRIPT = 'Rscript.exe'");
  await write('scripts/verify-install.mjs',`import fs from 'node:fs'; fs.writeFileSync('used-node.txt',process.execPath);`);
  const ps = path.join(process.env.WINDIR,'System32/WindowsPowerShell/v1.0/powershell.exe');
  await promisify(execFile)(ps,['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(app,'scripts/install.ps1'),'-Offline'],{
    windowsHide:true,timeout:45000,env:{...process.env,FIGURE_NODE:bare},
  });
  const used = await fs.readFile(path.join(app,'used-node.txt'),'utf8');
  assert.equal(await fs.realpath(used),await fs.realpath(privateExe));
  assert(!(await fs.readdir(path.join(app,'.runtime'))).some(file=>file.startsWith('node.incomplete-')));
});
