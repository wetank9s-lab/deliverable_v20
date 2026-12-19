// V16 P1-1：全量真实本地交互验证（任意测试数据，非采集固定数据）
// 所有操作隔离在本地页面数据层，不触发合成/支付/云端。
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const net = require('node:net')
const { ROOT, MP, SHOTS, REP, CLI, automator } = require('./_env.cjs')
const PORT = 9430
const sleep = ms => new Promise(r => setTimeout(r, ms))
function waitPort(p,t){const t0=Date.now();return new Promise((res,rej)=>{const tick=()=>{const s=net.connect(p,'127.0.0.1');s.once('connect',()=>{s.destroy();res(true)});s.once('error',()=>{s.destroy();Date.now()-t0>t?rej(new Error('port timeout')):setTimeout(tick,600)})};tick()})}
const inPage=(mp,fn,...args)=>mp.evaluate(new Function('__args',`const page=getCurrentPages().slice(-1)[0];return (${fn.toString()})(page,__args)`),...args)

async function main(){
  const line=`"${CLI}" auto --project "${MP}" --auto-port ${PORT} --lang zh`
  const child=spawn(line,{shell:true,stdio:['ignore','pipe','pipe']})
  let log='';child.stdout.on('data',d=>log+=d.toString());child.stderr.on('data',d=>log+=d.toString())
  await waitPort(PORT,150000).catch(()=>{throw new Error('auto port failed\n'+log.slice(-800))})
  await sleep(1500)
  const mp=await automator.connect({wsEndpoint:`ws://127.0.0.1:${PORT}`})
  const t0=Date.now();while(Date.now()-t0<30000){try{const n=await mp.evaluate(()=>getCurrentPages?getCurrentPages().length:0);if(n>0)break}catch(e){}await sleep(600)}

  const results={probedAt:new Date().toISOString(),cases:{}}

  // 1) 文本输入：多组任意数据（含边界：空、英文、中文、emoji、数字混合）
  await mp.evaluate(()=>wx.reLaunch({url:'/pages/editor/editor?state=default'}));await sleep(900)
  const texts=['','hello world','今天天气不错ABC123','😀台词测试','x'.repeat(100)]
  results.cases.textInput=[]
  for(const val of texts){
    const r=await inPage(mp,(page,args)=>{page.onInput({detail:{value:args.v}});return {text:page.data.text,count:page.data.count}},{v:val})
    results.cases.textInput.push({input:val.slice(0,20),len:val.length,...r,ok:r.text===val&&r.count===val.length})
  }
  // 清空
  const cleared=await inPage(mp,page=>{page.onClear();return {text:page.data.text,count:page.data.count}})
  results.cases.clear={...cleared,ok:cleared.text===''&&cleared.count===0}

  // 2) 状态切换：遍历全部 6 个 editor 状态，断言 data.state
  results.cases.stateSwitch=[]
  for(const st of ['default','keyboard-collapsed','multi-pronunciation','pause-panel','text-input','voice-settings']){
    const r=await inPage(mp,(page,args)=>{const ok=page.applyState(args.s);return {ok,state:page.data.state,text:page.data.text,count:page.data.count}},{s:st})
    results.cases.stateSwitch.push({want:st,...r,ok:r.ok&&r.state===st})
  }

  // 3) 搜索过滤：多组关键词（命中/不命中/空）
  await mp.evaluate(()=>wx.reLaunch({url:'/pkg-shop/voice-shop/voice-shop?state=default'}));await sleep(900)
  results.cases.search=[]
  for(const q of ['魔云熙','不存在的发音人XYZ','']){
    const r=await inPage(mp,(page,args)=>{page.onSearch({detail:{value:args.q}});return {q:page.data.q,hits:page.data.searchHits}},{q})
    results.cases.search.push({query:q,...r,ok:r.q===q&&typeof r.hits==='number'})
  }

  // 4) tab 跳转 + 返回
  await inPage(mp,page=>page.goTab({currentTarget:{dataset:{to:'pkg-tool/tool/tool'}}}))
  await sleep(1800)
  const tabRoute=await mp.evaluate(()=>getCurrentPages().slice(-1)[0].route)
  results.cases.tabNav={to:tabRoute,ok:tabRoute==='pkg-tool/tool/tool'}

  // 汇总
  const all=[]
  for(const [k,v] of Object.entries(results.cases)){
    const arr=Array.isArray(v)?v:[v]
    all.push(...arr.map(x=>x.ok!==false))
  }
  results.summary={total:all.length,passed:all.filter(Boolean).length,verdict:all.every(Boolean)?'PASS':'NEEDS_REVIEW'}
  fs.writeFileSync(path.join(REP,'interactions.json'),JSON.stringify(results,null,2))
  console.log(JSON.stringify(results.summary,null,2))
  for(const [k,v] of Object.entries(results.cases)){
    const arr=Array.isArray(v)?v:[v];console.log(k,arr.map(x=>x.ok).join(','))
  }
  try{await mp.disconnect()}catch(e){};child.kill()
}
main().catch(e=>{console.error('interactions failed:',e.message);process.exit(1)})
