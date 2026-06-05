const http = require("http");
const fs   = require("fs");
const path = require("path");
const { URL } = require("url");

const PORT      = process.env.PORT || 8080;
const ROOT      = path.join(__dirname, "public");
const DATA_FILE = path.join(__dirname, "data.json");

function loadData() {
  try { if (fs.existsSync(DATA_FILE)) return JSON.parse(fs.readFileSync(DATA_FILE,"utf8")); } catch {}
  return { priorityRequests:{}, sessions:{}, chatRooms:{} };
}
function saveData() {
  try { fs.writeFileSync(DATA_FILE, JSON.stringify(db,null,2),"utf8"); } catch(e){ console.error("Save:",e.message); }
}
let db = loadData();
if (!db.chatRooms) db.chatRooms={};

const MIME = {
  ".html":"text/html; charset=utf-8",".js":"application/javascript; charset=utf-8",
  ".css":"text/css; charset=utf-8",".json":"application/json; charset=utf-8",
  ".txt":"text/plain; charset=utf-8",".ico":"image/x-icon",".png":"image/png",
  ".webmanifest":"application/manifest+json",
};

function send(res,status,body,type="text/plain; charset=utf-8"){
  res.writeHead(status,{"Content-Type":type,"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"GET,POST,PATCH,DELETE,OPTIONS","Access-Control-Allow-Headers":"Content-Type"});
  res.end(body);
}
function json(res,status,payload){ send(res,status,JSON.stringify(payload),"application/json; charset=utf-8"); }
function readBody(req){
  return new Promise((resolve,reject)=>{
    let buf="";
    req.on("data",c=>{buf+=c;if(buf.length>2_000_000)reject(new Error("Too large"));});
    req.on("end",()=>{try{resolve(buf?JSON.parse(buf):{});}catch{reject(new Error("Bad JSON"));}});
    req.on("error",reject);
  });
}
function trackerKey(input){
  const v=String(input||"").trim().toLowerCase();
  const m=v.match(/https:\/\/archipelago\.gg\/tracker\/[^/\s]+/i);
  return m?m[0].toLowerCase():v;
}

function serveStatic(req,res){
  let fp=req.url==="/"?"/index.html":req.url;
  fp=decodeURIComponent(fp.split("?")[0]);
  const abs=path.join(ROOT,fp);
  if(!abs.startsWith(ROOT)){send(res,403,"Forbidden");return;}
  fs.readFile(abs,(err,data)=>{
    if(err){send(res,404,"Not found");return;}
    const ext=path.extname(abs).toLowerCase();
    send(res,200,data,MIME[ext]||"application/octet-stream");
  });
}

async function proxy(req,res){
  try{
    const u=new URL(req.url,`http://${req.headers.host}`);
    const target=u.searchParams.get("url");
    if(!target){send(res,400,"Missing ?url=");return;}
    const parsed=new URL(target);
    if(parsed.hostname!=="archipelago.gg"){send(res,400,"Only archipelago.gg");return;}
    const up=await fetch(target,{headers:{"User-Agent":"Archipelago-Tracker-Proxy"}});
    send(res,up.ok?200:up.status,await up.text(),"text/html; charset=utf-8");
  }catch(e){send(res,500,"Proxy error: "+e.message);}
}

async function handleSessions(req,res,u){
  if(req.method==="GET"){
    const key=trackerKey(u.searchParams.get("trackerUrl"));
    if(!key)return json(res,400,{error:"trackerUrl required"});
    return json(res,200,{sessions:db.sessions[key]||{}});
  }
  if(req.method==="POST"){
    const d=await readBody(req);
    const key=trackerKey(d.trackerUrl);
    if(!key||!d.playerName)return json(res,400,{error:"trackerUrl + playerName required"});
    if(!db.sessions[key])db.sessions[key]={};
    db.sessions[key][d.playerName]={playerName:d.playerName,checksDone:d.checksDone??0,checksTotal:d.checksTotal??0,progressPercent:d.progressPercent??0,receivedCount:d.receivedCount??0,sentCount:d.sentCount??0,game:d.game??"",updatedAt:Date.now()};
    saveData(); return json(res,200,{ok:true});
  }
  return json(res,405,{error:"Method not allowed"});
}

async function handlePriority(req,res,u,pathname){
  if(req.method==="GET"){
    const key=trackerKey(u.searchParams.get("trackerUrl"));
    if(!key)return json(res,400,{error:"trackerUrl required"});
    return json(res,200,{requests:db.priorityRequests[key]||[]});
  }
  if(req.method==="POST"){
    const d=await readBody(req);const key=trackerKey(d.trackerUrl);
    if(!key)return json(res,400,{error:"trackerUrl required"});
    const item={id:d.id||`${Date.now()}-${Math.random().toString(36).slice(2,8)}`,requester:String(d.requester||"").trim(),targetPlayer:String(d.targetPlayer||"").trim(),item:String(d.item||"").trim(),location:String(d.location||"").trim(),createdAt:Number(d.createdAt||Date.now()),status:d.status||"pending"};
    if(!item.requester||!item.targetPlayer||!item.item)return json(res,400,{error:"Missing fields"});
    if(!db.priorityRequests[key])db.priorityRequests[key]=[];
    db.priorityRequests[key].push(item);saveData();return json(res,201,{request:item});
  }
  if(req.method==="PATCH"){
    const id=decodeURIComponent(pathname.split("/").pop());const d=await readBody(req);
    const key=trackerKey(d.trackerUrl);if(!key)return json(res,400,{error:"trackerUrl required"});
    const list=db.priorityRequests[key]||[];const entry=list.find(r=>r.id===id);
    if(!entry)return json(res,404,{error:"Not found"});
    entry.status=d.status||entry.status;saveData();return json(res,200,{request:entry});
  }
  return json(res,405,{error:"Method not allowed"});
}

const MAX_MSGS=200;
function chatKey(trackerUrl,room){ return trackerKey(trackerUrl)+"__"+String(room||"lobby").replace(/[^a-zA-Z0-9_-]/g,"_"); }

async function handleChat(req,res,u){
  if(req.method==="GET"){
    const key=chatKey(u.searchParams.get("trackerUrl"),u.searchParams.get("room"));
    const since=Number(u.searchParams.get("since")||0);
    const msgs=(db.chatRooms[key]||[]).filter(m=>m.ts>since);
    return json(res,200,{messages:msgs});
  }
  if(req.method==="POST"){
    const d=await readBody(req);const key=chatKey(d.trackerUrl,d.room);
    const msg={id:`${Date.now()}-${Math.random().toString(36).slice(2,6)}`,from:String(d.from||"Anonyme").trim().slice(0,32),text:String(d.text||"").trim().slice(0,500),room:String(d.room||"lobby"),system:Boolean(d.system),ts:Date.now()};
    if(!msg.text&&!msg.system)return json(res,400,{error:"Empty message"});
    if(!db.chatRooms[key])db.chatRooms[key]=[];
    db.chatRooms[key].push(msg);
    if(db.chatRooms[key].length>MAX_MSGS)db.chatRooms[key]=db.chatRooms[key].slice(-MAX_MSGS);
    saveData();return json(res,201,{message:msg});
  }
  if(req.method==="DELETE"){
    const key=chatKey(u.searchParams.get("trackerUrl"),u.searchParams.get("room"));
    db.chatRooms[key]=[];saveData();return json(res,200,{ok:true});
  }
  return json(res,405,{error:"Method not allowed"});
}

const server=http.createServer(async(req,res)=>{
  if(req.method==="OPTIONS"){res.writeHead(204,{"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"GET,POST,PATCH,DELETE,OPTIONS","Access-Control-Allow-Headers":"Content-Type"});res.end();return;}
  const u=new URL(req.url,`http://${req.headers.host}`);
  const pathname=u.pathname;
  try{
    if(pathname.startsWith("/proxy"))             return proxy(req,res);
    if(pathname==="/api/sessions")                return handleSessions(req,res,u);
    if(pathname.startsWith("/api/priority-requests")) return handlePriority(req,res,u,pathname);
    if(pathname==="/api/chat")                    return handleChat(req,res,u);
    serveStatic(req,res);
  }catch(e){console.error(e);json(res,500,{error:e.message});}
});

server.listen(PORT,()=>console.log(`✦ Archipelago Tracker PWA → http://localhost:${PORT}`));
