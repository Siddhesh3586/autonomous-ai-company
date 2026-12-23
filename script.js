"use strict";
/* ApexOS — autonomous AI company engine.
   Phase 1: local PIN + rule-based local planner (labelled).
   Phase 2 (config.js filled): Supabase login + cloud sync + real LLM
   agents through the Cloudflare Worker. Nothing is emailed / paid /
   published by this code, and a task is only marked complete when a
   real output artifact exists. */
(function () {

/* ================= Pure engine (testable in Node via window.ApexEngine) ================= */
function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];});}
function round2(n){return Math.round((Number(n)||0)*100)/100;}
function money(n){return "₹"+(Number(n)||0).toLocaleString("en-IN",{maximumFractionDigits:2});}

function calcTotals(items,gstPct){
  var lines=(items||[]).map(function(it){
    var qty=Number(it.qty)||0, rate=Number(it.rate)||0;
    return {desc:String(it.desc||""),qty:qty,rate:rate,amount:round2(qty*rate)};
  });
  var subtotal=round2(lines.reduce(function(a,l){return a+l.amount;},0));
  var gstRate=Number(gstPct)||0;
  var gst=round2(subtotal*gstRate/100);
  return {lines:lines,subtotal:subtotal,gstPct:gstRate,gst:gst,total:round2(subtotal+gst)};
}

function qaCheck(html){
  var src=String(html||"");
  var checks=[];
  function add(id,label,pass,detail){checks.push({id:id,label:label,pass:!!pass,detail:detail||""});}
  var titleM=src.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  var title=titleM?titleM[1].trim():"";
  add("doctype","DOCTYPE declared",/^\s*<!doctype html>/i.test(src),/^\s*<!doctype html>/i.test(src)?"<!DOCTYPE html> found":"Missing <!DOCTYPE html>");
  add("lang","html lang attribute",/<html[^>]*\blang\s*=\s*["'][^"']+["']/i.test(src),"");
  add("title","Title present",title.length>0,title?('"'+title+'"'):"No <title> found");
  add("title-length","Title length 10–70 chars",title.length>=10&&title.length<=70,title.length+" chars");
  add("viewport","Meta viewport",/<meta[^>]*name\s*=\s*["']viewport["']/i.test(src),"Required for mobile rendering");
  var descM=src.match(/<meta[^>]*name\s*=\s*["']description["'][^>]*content\s*=\s*["']([^"']*)["']/i)||src.match(/<meta[^>]*content\s*=\s*["']([^"']*)["'][^>]*name\s*=\s*["']description["']/i);
  add("description","Meta description",!!(descM&&descM[1].trim().length>=20),descM?(descM[1].trim().length+" chars"):"Missing or too short");
  var h1=(src.match(/<h1[\s>]/gi)||[]).length;
  add("h1","Exactly one H1",h1===1,h1+" H1 heading(s) found");
  var imgs=src.match(/<img\b[^>]*>/gi)||[];
  var withAlt=imgs.filter(function(t){return /\balt\s*=\s*["'][^"']+["']/i.test(t);}).length;
  add("img-alt","Image alt coverage",imgs.length===0||withAlt===imgs.length,imgs.length?withAlt+"/"+imgs.length+" images have alt text":"No images");
  var links=src.match(/<a\b[^>]*>/gi)||[];
  var emptyHref=links.filter(function(t){var m=t.match(/\bhref\s*=\s*["']([^"']*)["']/i);return !m||m[1].trim()===""||m[1].trim()==="#";}).length;
  add("links","No empty/placeholder links",emptyHref===0,links.length+" link(s), "+emptyHref+" empty or '#'");
  var passed=checks.filter(function(c){return c.pass;}).length;
  return {checks:checks,passed:passed,total:checks.length,score:checks.length?Math.round(passed/checks.length*100):0,allPass:passed===checks.length};
}

function parseRequirements(text){
  var t=String(text||"");
  function grab(labels){
    for(var i=0;i<labels.length;i++){
      var re=new RegExp(labels[i]+"\\s*[:\\-]\\s*([^\\n.;]+)","i");
      var m=t.match(re); if(m&&m[1].trim()) return m[1].trim();
    } return "";
  }
  var servicesRaw=grab(["services","service","offerings","features"]);
  var services=servicesRaw?servicesRaw.split(/,| and /i).map(function(s){return s.trim();}).filter(Boolean):[];
  return {
    businessName:grab(["business name","business","company name","company","brand","shop name","name"]),
    industry:grab(["industry","business type","type","category"]),
    services:services,
    color:grab(["colou?r","theme","brand colou?r"]),
    city:grab(["city","location","based in"]),
    phone:grab(["phone","mobile","whatsapp","contact"])
  };
}

var COLOR_MAP={green:"#0f766e",emerald:"#059669",blue:"#1d4ed8",navy:"#1e3a5f",red:"#b91c1c",maroon:"#7f1d1d",orange:"#c2410c",amber:"#b45309",purple:"#6d28d9",pink:"#be185d",teal:"#0f766e",black:"#111827",gold:"#92400e",brown:"#78350f"};
function resolveColor(c){
  if(!c) return "#0f766e";
  var s=String(c).trim().toLowerCase();
  if(/^#[0-9a-f]{3,8}$/.test(s)) return s;
  for(var k in COLOR_MAP){ if(s.indexOf(k)>-1) return COLOR_MAP[k]; }
  return "#0f766e";
}

function generateWebsite(opts){
  opts=opts||{};
  var name=String(opts.businessName||"Your Business").trim()||"Your Business";
  var industry=String(opts.industry||"local business").trim()||"local business";
  var services=(opts.services&&opts.services.length?opts.services:["Quality Service","Expert Team","Affordable Pricing","Fast Support"]).slice(0,8);
  var color=resolveColor(opts.color);
  var city=opts.city?String(opts.city).trim():"";
  var phone=opts.phone?String(opts.phone).trim():"";
  var desc=name+" — trusted "+industry+(city?" in "+city:"")+". "+services.slice(0,3).join(", ")+". Contact us today.";
  var cards=services.map(function(s){
    return '      <article class="card"><h3>'+esc(s)+'</h3><p>Professional '+esc(String(s).toLowerCase())+' delivered with care, clear pricing and on-time support from the '+esc(name)+' team.</p></article>';
  }).join("\n");
  var listItems=services.map(function(s){return "        <li>"+esc(s)+"</li>";}).join("\n");
  return "<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n<meta charset=\"UTF-8\">\n"
  +"<meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">\n"
  +"<title>"+esc(name)+" | "+esc(industry)+(city?" in "+esc(city):"")+"</title>\n"
  +"<meta name=\"description\" content=\""+esc(desc)+"\">\n"
  +"<style>\n:root{--brand:"+color+";--ink:#14202b;--muted:#5b6b7a;--bg:#f7f9fa}\n"
  +"*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;color:var(--ink);background:var(--bg);line-height:1.6}\n"
  +"header{position:sticky;top:0;background:#fff;border-bottom:1px solid #e3e9ee;padding:14px 5vw;display:flex;justify-content:space-between;align-items:center}\n"
  +".logo{font-weight:800;font-size:1.2rem;color:var(--brand)}nav a{color:var(--ink);text-decoration:none;margin-left:20px;font-weight:600}\n"
  +".hero{background:linear-gradient(135deg,var(--brand),#0b2e2a);color:#fff;padding:72px 5vw;text-align:center}\n"
  +".hero h1{font-size:clamp(2rem,5vw,3.2rem);margin:0 0 12px;line-height:1.15}.hero p{max-width:640px;margin:0 auto 26px;opacity:.92}\n"
  +".btn{display:inline-block;background:#fff;color:var(--brand);font-weight:700;padding:13px 28px;border-radius:99px;text-decoration:none}\n"
  +"section{padding:56px 5vw;max-width:1100px;margin:0 auto}h2{font-size:1.7rem;margin:0 0 8px}.sub{color:var(--muted);margin:0 0 28px}\n"
  +".grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:18px}\n"
  +".card{background:#fff;border:1px solid #e3e9ee;border-radius:16px;padding:24px}.card h3{margin:0 0 8px;color:var(--brand)}.card p{margin:0;color:var(--muted)}\n"
  +".about{background:#fff;border:1px solid #e3e9ee;border-radius:16px;padding:28px}.about ul{columns:2;padding-left:20px}\n"
  +"footer{background:#0e1a22;color:#c7d3dd;text-align:center;padding:34px 5vw}footer a{color:#fff}\n"
  +"@media(max-width:640px){nav{display:none}.about ul{columns:1}}\n</style>\n</head>\n<body>\n"
  +"<header><div class=\"logo\">"+esc(name)+"</div><nav><a href=\"#services\">Services</a><a href=\"#about\">About</a><a href=\"#contact\">Contact</a></nav></header>\n"
  +"<div class=\"hero\"><h1>Welcome to "+esc(name)+"</h1><p>Your trusted "+esc(industry)+(city?" in "+esc(city):"")+" — quality work, honest pricing and service you can rely on.</p>"
  +"<a class=\"btn\" href=\"#contact\">Get in Touch</a></div>\n"
  +"<section id=\"services\"><h2>Our Services</h2><p class=\"sub\">Everything you need, under one roof.</p><div class=\"grid\">\n"+cards+"\n</div></section>\n"
  +"<section id=\"about\"><h2>About "+esc(name)+"</h2><p class=\"sub\">Why customers choose us.</p><div class=\"about\"><p>"+esc(name)+" is a dedicated "+esc(industry)+(city?" based in "+esc(city):"")+" focused on doing great work for every customer — clear communication, fair prices and results that speak for themselves.</p><ul>\n"+listItems+"\n</ul></div></section>\n"
  +"<section id=\"contact\"><h2>Contact Us</h2><p class=\"sub\">"+(phone?"Call or WhatsApp us at <strong>"+esc(phone)+"</strong>. ":"Reach out today for a free quote. ")+(city?"We proudly serve "+esc(city)+" and nearby areas.":"")+"</p>"
  +(phone?"<p><a class=\"btn\" style=\"background:var(--brand);color:#fff\" href=\"tel:"+esc(phone.replace(/[^+0-9]/g,""))+"\">Call "+esc(phone)+"</a></p>":"")
  +"</section>\n"
  +"<footer><p>© "+new Date().getFullYear()+" "+esc(name)+". All rights reserved.</p><p><a href=\"#services\">Services</a> · <a href=\"#about\">About</a> · <a href=\"#contact\">Contact</a></p></footer>\n"
  +"</body>\n</html>";
}

var DEPT_KEYWORDS=[
  {dept:"Website Development",words:["website","web","site","landing","ecommerce","e-commerce","shop","portal","app","develop","build","frontend","backend"]},
  {dept:"Research & Innovation",words:["research","market","competitor","trend","opportunity","analyse","analyze","study"]},
  {dept:"Order & Sales",words:["order","sale","client","quotation","quote","lead","customer requirement","sell"]},
  {dept:"Quality Assurance",words:["test","qa","quality","bug","security","performance","responsive"]},
  {dept:"Marketing",words:["marketing","seo","social","content","advertis","campaign","promote","brand"]},
  {dept:"Customer Support",words:["support","complaint","query","follow-up","follow up","helpdesk"]},
  {dept:"Finance",words:["invoice","finance","revenue","expense","budget","payment","billing","gst"]},
  {dept:"Human Resources",words:["hire","recruit","employee","training","performance review","hr "]}
];
function planObjective(objective,employees){
  var text=String(objective||"").trim();
  var low=" "+text.toLowerCase()+" ";
  var matched=DEPT_KEYWORDS.filter(function(d){return d.words.some(function(w){return low.indexOf(w)>-1;});}).map(function(d){return d.dept;});
  if(!matched.length) matched=["Research & Innovation","Website Development","Quality Assurance"];
  if(matched.indexOf("Quality Assurance")===-1 && matched.indexOf("Website Development")>-1) matched.push("Quality Assurance");
  var emps=employees||[];
  function pick(dept){
    var pool=emps.filter(function(e){return e.department===dept && e.status!=="Paused";});
    if(!pool.length) return null;
    var specialists=pool.filter(function(e){return !/Manager$/.test(e.title);});
    return (specialists[0]||pool[0]);
  }
  function managerOf(dept){
    return emps.filter(function(e){return e.department===dept && /Manager$/.test(e.title);})[0]||null;
  }
  var tasks=matched.map(function(dept,i){
    var assignee=pick(dept), mgr=managerOf(dept);
    return {
      title:dept+" workstream: "+(text.length>64?text.slice(0,64)+"…":text),
      department:dept,
      assigneeId:assignee?assignee.id:null,
      assigneeName:assignee?assignee.name:"Unassigned (all paused)",
      managerId:mgr?mgr.id:null, managerName:mgr?mgr.name:"",
      description:"Execute the "+dept+" part of the founder objective using the local engine. Produce a written artifact; do not claim external actions.",
      order:i+1
    };
  });
  var sensitive=/deliver|publish|deploy|invoice|send|payment|refund|delete/i.test(text);
  return {objective:text,departments:matched,tasks:tasks,needsApproval:sensitive,
    note:"Rule-based local planner — connect LLM backend in Settings for true AI agents."};
}

function isDelayed(task,todayStr){
  if(!task||!task.deadline) return false;
  if(task.status==="Completed"||task.status==="Done") return false;
  var today=todayStr||new Date().toISOString().slice(0,10);
  return String(task.deadline).slice(0,10)<today;
}

function deployInstructions(businessName){
  return "DEPLOYMENT INSTRUCTIONS — "+(businessName||"Website")+"\n"
  +"Status: PENDING FOUNDER PUBLISH. ApexOS has not deployed anything.\n\n"
  +"Option A — GitHub Pages (free):\n"
  +"1. Create a new GitHub repository (e.g. "+String(businessName||"website").toLowerCase().replace(/[^a-z0-9]+/g,"-")+")\n"
  +"2. Upload the downloaded index.html to the repository root.\n"
  +"3. Repo Settings → Pages → Source: Deploy from branch → main / (root) → Save.\n"
  +"4. After ~1 minute the site is live at https://<username>.github.io/<repo>/\n\n"
  +"Option B — Netlify Drop (free):\n"
  +"1. Open app.netlify.com/drop and drag the index.html file in.\n"
  +"2. Netlify gives you a live URL immediately; rename it in Site settings.\n\n"
  +"Option C — Any web host: upload index.html to the public_html / www root via FTP or the host file manager.\n\n"
  +"Before sharing with the client: open the live URL on a phone, check the contact number, and only then mark the order Delivered in ApexOS.";
}

function parsePlanTasks(text){
  var m=String(text||"").match(/\{[\s\S]*"tasks"[\s\S]*\}/);
  if(!m)return [];
  try{
    var parsed=JSON.parse(m[0]);
    if(!Array.isArray(parsed.tasks))return [];
    return parsed.tasks.filter(function(t){return t&&t.title;}).slice(0,12).map(function(t){
      return {title:String(t.title).slice(0,160),department:String(t.department||"").slice(0,60),
        description:String(t.description||"").slice(0,1200)};
    });
  }catch(e){return [];}
}

var ApexEngine={esc:esc,round2:round2,money:money,calcTotals:calcTotals,qaCheck:qaCheck,
  parseRequirements:parseRequirements,resolveColor:resolveColor,generateWebsite:generateWebsite,
  planObjective:planObjective,isDelayed:isDelayed,parsePlanTasks:parsePlanTasks,deployInstructions:deployInstructions,DEPT_KEYWORDS:DEPT_KEYWORDS};
if(typeof window!=="undefined") window.ApexEngine=ApexEngine;
if(typeof globalThis!=="undefined") globalThis.ApexEngine=ApexEngine;
if(typeof document==="undefined") return; /* Node vm test: engine only */


/* ================= Organisation seed ================= */
var DEPARTMENTS=["Executive Office","Website Development","Research & Innovation","Order & Sales","Quality Assurance","Marketing","Customer Support","Finance","Human Resources"];
var ROSTER=[
  ["Aarav Mehta","AI CEO","Executive Office","Founder Siddhesh","Company strategy, planning, approvals and daily executive reporting",["planner","reports","approvals"]],
  ["Kavya Rao","Chief Operating Officer (COO)","Executive Office","AI CEO","Operations, cross-department coordination and delivery tracking",["operations","tracking"]],
  ["Rohan Verma","Chief Technology Officer (CTO)","Executive Office","AI CEO","Technical architecture, code review and release readiness",["architecture","review"]],
  ["Meera Iyer","Chief Financial Officer (CFO)","Executive Office","AI CEO","Budgets, revenue, expenses and financial controls",["finance","ledger"]],
  ["Arjun Nair","Chief Marketing Officer (CMO)","Executive Office","AI CEO","Brand, campaigns and growth strategy",["marketing","seo"]],
  ["Vikram Shah","Development Manager","Website Development","CTO","Owns development delivery, task allocation and code quality",["planning","review"]],
  ["Sana Khan","Frontend Team Leader","Website Development","Development Manager","Frontend standards, UI reviews and mentoring",["html","css","javascript"]],
  ["Dev Patel","Backend Team Leader","Website Development","Development Manager","Backend architecture, APIs and data layer reviews",["api","database"]],
  ["Ishita Bose","React Developer","Website Development","Frontend Team Leader","React components and interactive interfaces",["react","javascript"]],
  ["Nikhil Gupta","UI Developer","Website Development","Frontend Team Leader","Responsive layouts, styling and design implementation",["css","responsive"]],
  ["Farah Sheikh","Database Developer","Website Development","Backend Team Leader","Schema design, queries and data integrity",["sql","schema"]],
  ["Karan Malhotra","API Integration Specialist","Website Development","Backend Team Leader","Third-party APIs, webhooks and integrations",["api","webhooks"]],
  ["Tara Menon","DevOps Engineer","Website Development","Development Manager","Build, deployment instructions and hosting readiness",["deploy","ci"]],
  ["Aditya Kulkarni","Research Manager","Research & Innovation","AI CEO","Research priorities, briefs and knowledge base quality",["research","briefs"]],
  ["Priya Desai","Market Research Agent","Research & Innovation","Research Manager","Market size, demand and customer insight research",["market","insights"]],
  ["Rahul Joshi","Competitor Analysis Agent","Research & Innovation","Research Manager","Competitor tracking and comparison tables",["competitors"]],
  ["Ananya Pillai","Technology Research Agent","Research & Innovation","Research Manager","New tools, frameworks and technology evaluation",["technology"]],
  ["Sameer Qureshi","Business Opportunity Researcher","Research & Innovation","Research Manager","New service and revenue opportunity scouting",["opportunities"]],
  ["Divya Reddy","Product Research Agent","Research & Innovation","Research Manager","Product ideas, features and validation research",["product"]],
  ["Manish Tiwari","Sales Manager","Order & Sales","COO","Sales pipeline, order intake quality and client outcomes",["sales","pipeline"]],
  ["Ritu Sharma","Order Manager","Order & Sales","Sales Manager","Order processing, status updates and handoffs",["orders"]],
  ["Varun Chopra","Customer Requirement Analyst","Order & Sales","Sales Manager","Turning client briefs into clear requirement specs",["requirements"]],
  ["Pooja Agarwal","Quotation Agent","Order & Sales","Sales Manager","Quotations, pricing breakdowns and GST math",["quotations","gst"]],
  ["Harsh Vardhan","Client Communication Agent","Order & Sales","Sales Manager","Drafting client updates for founder approval (never auto-sent)",["drafts"]],
  ["Neha Saxena","Order Tracking Agent","Order & Sales","Sales Manager","Deadline tracking and delay alerts",["tracking"]],
  ["Suresh Pillai","QA Manager","Quality Assurance","CTO","Test strategy, release gates and defect triage",["testing","gates"]],
  ["Lakshmi Venkat","Website Testing Agent","Quality Assurance","QA Manager","Functional and content checks on generated websites",["qa-checker"]],
  ["Imran Shaikh","Security Testing Agent","Quality Assurance","QA Manager","Basic security hygiene checks and risk notes",["security"]],
  ["Gauri Patil","Performance Testing Agent","Quality Assurance","QA Manager","Page weight, load behaviour and performance notes",["performance"]],
  ["Yash Thakur","Responsive Design Testing Agent","Quality Assurance","QA Manager","Mobile layout and viewport verification",["responsive"]],
  ["Shruti Kulkarni","Marketing Manager","Marketing","CMO","Campaign planning and marketing calendar",["campaigns"]],
  ["Akash Yadav","SEO Specialist","Marketing","Marketing Manager","SEO titles, meta descriptions and keyword targeting",["seo"]],
  ["Rhea Kapoor","Content Writer","Marketing","Marketing Manager","Website copy, captions and content outlines",["content"]],
  ["Zoya Ansari","Social Media Agent","Marketing","Marketing Manager","Social captions and post drafts (founder posts manually)",["social"]],
  ["Naveen Kumar","Advertising Research Agent","Marketing","Marketing Manager","Ad channel and audience research",["ads-research"]],
  ["Deepika Rao","Support Manager","Customer Support","COO","Support quality, escalations and response drafts",["support"]],
  ["Rohit Bansal","Customer Query Agent","Customer Support","Support Manager","Answering customer queries from approved information",["queries"]],
  ["Simran Kaur","Complaint Handling Agent","Customer Support","Support Manager","Complaint logging, resolution drafts and follow-up",["complaints"]],
  ["Abhishek Rana","Customer Follow-up Agent","Customer Support","Support Manager","Post-delivery follow-ups and satisfaction checks",["follow-up"]],
  ["Kiran Bedi","Finance Manager","Finance","CFO","Ledger accuracy, invoicing and monthly reporting",["ledger","invoices"]],
  ["Manoj Dubey","Invoice Generation Agent","Finance","Finance Manager","Invoice creation with GST math (founder approves sending)",["invoices","gst"]],
  ["Shalini Mishra","Expense Tracking Agent","Finance","Finance Manager","Expense recording and category tracking",["expenses"]],
  ["Rajesh Khanna","Revenue Analysis Agent","Finance","Finance Manager","Revenue trends and monthly summaries",["revenue"]],
  ["Vandana Singh","HR Manager","Human Resources","COO","AI employee roster, roles and performance reviews",["hr","roster"]],
  ["Chirag Mehta","AI Employee Recruitment Agent","Human Resources","HR Manager","Drafting new AI employee role profiles for founder approval",["recruitment"]],
  ["Bhavna Joshi","Performance Monitoring Agent","Human Resources","HR Manager","Task completion and performance score monitoring",["performance"]],
  ["Gaurav Sethi","Training & Knowledge Agent","Human Resources","HR Manager","Knowledge base upkeep and agent training notes",["knowledge"]]
];
var MODEL_LABEL="Local engine (LLM not connected)";
function initials(name){return name.split(/\s+/).map(function(w){return w[0];}).slice(0,2).join("").toUpperCase();}
function seedEmployees(){
  return ROSTER.map(function(r,i){
    return {id:"EMP-"+String(i+1).padStart(3,"0"),name:r[0],title:r[1],department:r[2],
      manager:r[3],responsibilities:r[4],model:MODEL_LABEL,tools:r[5],
      permissions:["read-company-data","create-artifacts"],status:"Idle",currentTask:"",
      history:[],performanceScore:0,avatar:initials(r[0])};
  });
}
function seedState(){
  var now=new Date().toISOString();
  return {version:1,pinHash:null,updatedAt:now,ceoPlans:[],
    settings:{companyName:"ApexOS",founderName:"Siddhesh",backendUrl:"",backendKey:""},
    employees:seedEmployees(),tasks:[],projects:[],orders:[],customers:[],
    messages:[{id:"MSG-001",from:"Aarav Mehta (AI CEO)",to:"Founder Siddhesh",subject:"Welcome to ApexOS — setup complete",
      body:"Founder, your company structure is ready: 5 executives, 8 departments and "+ROSTER.length+" AI employees on the roster.\n\nHonest status: I am currently a rule-based local planner, not a connected LLM. I can plan work, assign tasks, generate website files, run QA checks, prepare quotations/invoices and keep a full audit log — all inside this browser. Connect an LLM backend in Company Settings when you want true AI agents.\n\nNothing is emailed, published or charged without your approval. Give me an objective in the AI CEO tab, or create your first order in Orders.",
      input:"Company initialised",output:"Org structure seeded; zero activity recorded",at:now,read:false}],
    approvals:[],audit:[],ledger:[],invoices:[],research:[],campaigns:[],qaReports:[],
    counters:{task:0,project:0,order:0,msg:1,approval:0,customer:0,ledger:0,invoice:0,research:0,campaign:0,qa:0,emp:ROSTER.length,plan:0}};
}

/* ================= State ================= */
var LS_KEY="apexos-v1";
var state=null;
function loadState(){
  try{var raw=localStorage.getItem(LS_KEY); if(raw){var s=JSON.parse(raw); if(s&&s.version===1) return ensureCompat(s);}}catch(e){}
  return seedState();
}
function persistLocal(){try{localStorage.setItem(LS_KEY,JSON.stringify(state));}catch(e){toast("Storage full — export company JSON from Settings.","err");}}
function save(){if(state)state.updatedAt=nowISO();persistLocal();scheduleCloudSync();}
function uid(prefix,key){state.counters[key]=(state.counters[key]||0)+1;return prefix+"-"+String(state.counters[key]).padStart(3,"0");}
function nowISO(){return new Date().toISOString();}
function fmtDate(iso){if(!iso)return "—";var d=new Date(iso);return isNaN(d)?String(iso):d.toLocaleString("en-IN",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"});}
function todayStr(){return new Date().toISOString().slice(0,10);}
function audit(actor,action,detail){
  state.audit.unshift({at:nowISO(),actor:actor,action:action,detail:detail||""});
  if(state.audit.length>600) state.audit.length=600;
}
function sendMessage(from,to,subject,body,input,output){
  var m={id:uid("MSG","msg"),from:from,to:to,subject:subject,body:body,input:input||"",output:output||"",at:nowISO(),read:false};
  state.messages.unshift(m); return m;
}
function empById(id){return state.employees.filter(function(e){return e.id===id;})[0]||null;}
function empByTitle(t){return state.employees.filter(function(e){return e.title===t;})[0]||null;}
function recomputePerformance(emp){
  var done=emp.history.filter(function(h){return h.result==="Completed";}).length;
  emp.performanceScore=done?Math.min(100,60+done*8):0;
}
function toast(msg,kind){
  var root=document.getElementById("toastRoot"); if(!root) return;
  var el=document.createElement("div"); el.className="toast"+(kind?" "+kind:""); el.textContent=msg;
  root.appendChild(el); setTimeout(function(){el.remove();},4200);
}
function download(filename,content,mime){
  var blob=new Blob([content],{type:mime||"text/plain;charset=utf-8"});
  var a=document.createElement("a"); a.href=URL.createObjectURL(blob); a.download=filename;
  document.body.appendChild(a); a.click(); setTimeout(function(){URL.revokeObjectURL(a.href);a.remove();},400);
}
function badgeFor(status){
  var map={"Completed":"badge-green","Done":"badge-green","Active":"badge-green","Paid":"badge-green","Delivered":"badge-green","Approved":"badge-green","Pass":"badge-green",
    "Working":"badge-blue","In Progress":"badge-blue","Testing":"badge-blue","Running":"badge-blue",
    "Pending":"badge-amber","Awaiting Approval":"badge-amber","Waiting for Approval":"badge-amber","Under Review":"badge-amber","Partial":"badge-amber","Idle":"badge-amber",
    "Error":"badge-red","Rejected":"badge-red","Unpaid":"badge-red","Paused":"badge-red","Fail":"badge-red"};
  return '<span class="badge '+(map[status]||"")+'">'+esc(status)+"</span>";
}
function emptyState(title,sub){return '<div class="empty"><strong>'+esc(title)+"</strong>"+esc(sub||"")+"</div>";}
function delay(ms){return new Promise(function(r){setTimeout(r,ms);});}



/* ================= Phase 2: Supabase auth + cloud sync + LLM backend =================
   Active only when config.js provides SUPABASE_URL + publishable key
   (auth/sync) and BACKEND_URL or Settings override (LLM agents).
   Empty config = Phase 1 exactly: local PIN + local engine. */
var CFG=(typeof window!=="undefined"&&window.APEX_CONFIG)||{};
function supabaseConfigured(){return !!(CFG.SUPABASE_URL&&CFG.SUPABASE_PUBLISHABLE_KEY);}
function backendUrl(){return ((state&&state.settings&&state.settings.backendUrl)||CFG.BACKEND_URL||"").replace(/\/+$/,"");}
var session=null;
try{session=JSON.parse(localStorage.getItem("apexos-session")||"null");}catch(e){session=null;}
var syncState="local", syncTimer=null, suppressSync=false;
function llmConnected(){return !!(backendUrl()&&session&&session.access_token);}
function setSyncPill(txt){
  syncState=txt;
  var el=document.getElementById("syncPill"); if(!el)return;
  el.hidden=!supabaseConfigured();
  el.textContent=txt==="saved"?"☁ Saved":txt==="syncing"?"☁ Syncing…":txt==="offline"?"☁ Offline — will retry":txt==="error"?"☁ Sync error":"☁ Local only";
}
function persistSession(){
  try{
    if(session)localStorage.setItem("apexos-session",JSON.stringify(session));
    else localStorage.removeItem("apexos-session");
  }catch(e){}
}
function authHeaders(extra){
  var h={"apikey":CFG.SUPABASE_PUBLISHABLE_KEY,"Content-Type":"application/json"};
  if(session&&session.access_token)h["Authorization"]="Bearer "+session.access_token;
  if(extra)for(var k in extra)h[k]=extra[k];
  return h;
}
function friendlyAuthError(data,status){
  var m=(data&&(data.msg||data.message||data.error_description||data.error))||"";
  if(/invalid login credentials/i.test(m))return "Wrong email or password.";
  if(/already registered/i.test(m))return "Account already exists — log in instead.";
  if(/password/i.test(m)&&/6|short|weak/i.test(m))return "Password must be at least 6 characters.";
  if(/email/i.test(m)&&/invalid|valid/i.test(m))return "Enter a valid email address.";
  if(status===429)return "Too many attempts — wait a minute and try again.";
  return m||("Request failed (HTTP "+status+"). Check your connection and try again.");
}
async function authRequest(path,body){
  var resp=await fetch(CFG.SUPABASE_URL.replace(/\/+$/,"")+path,{
    method:"POST",headers:{"apikey":CFG.SUPABASE_PUBLISHABLE_KEY,"Content-Type":"application/json"},
    body:JSON.stringify(body)});
  var data=null; try{data=await resp.json();}catch(e){}
  if(!resp.ok)throw new Error(friendlyAuthError(data,resp.status));
  return data;
}
function adoptSession(data){
  if(data&&data.access_token){
    session={access_token:data.access_token,refresh_token:data.refresh_token||"",
      expires_at:Math.floor(Date.now()/1000)+(data.expires_in||3600),
      user:data.user?{id:data.user.id,email:data.user.email}:null};
    persistSession();
  }
  return session;
}
async function ensureFreshSession(){
  if(!session||!supabaseConfigured())return false;
  if(session.expires_at&&session.expires_at-Math.floor(Date.now()/1000)>120)return true;
  if(!session.refresh_token){session=null;persistSession();return false;}
  try{
    var data=await authRequest("/auth/v1/token?grant_type=refresh_token",{refresh_token:session.refresh_token});
    adoptSession(data); return !!session;
  }catch(e){session=null;persistSession();return false;}
}
async function signOut(){
  if(session&&supabaseConfigured()){
    try{await fetch(CFG.SUPABASE_URL.replace(/\/+$/,"")+"/auth/v1/logout",{method:"POST",headers:authHeaders()});}catch(e){}
  }
  session=null; persistSession(); setSyncPill("local");
}
function ensureCompat(s){
  if(!s||s.version!==1)return s;
  s.settings=s.settings||{companyName:"ApexOS",founderName:"Siddhesh",backendUrl:"",backendKey:""};
  if(!Array.isArray(s.ceoPlans))s.ceoPlans=[];
  if(!s.updatedAt)s.updatedAt="";
  return s;
}
async function cloudFetchState(){
  var resp=await fetch(CFG.SUPABASE_URL.replace(/\/+$/,"")+"/rest/v1/company_state?select=data,updated_at&user_id=eq."+encodeURIComponent(session.user.id),
    {headers:authHeaders()});
  if(!resp.ok)throw new Error("Cloud fetch failed (HTTP "+resp.status+")");
  var rows=await resp.json();
  return rows&&rows.length?rows[0]:null;
}
async function cloudPushState(){
  if(!session||!supabaseConfigured())return;
  if(!(await ensureFreshSession())){setSyncPill("error");return;}
  setSyncPill("syncing");
  try{
    var resp=await fetch(CFG.SUPABASE_URL.replace(/\/+$/,"")+"/rest/v1/company_state?on_conflict=user_id",{
      method:"POST",
      headers:authHeaders({"Prefer":"resolution=merge-duplicates,return=minimal"}),
      body:JSON.stringify({user_id:session.user.id,data:state,updated_at:state.updatedAt||nowISO()})});
    if(!resp.ok)throw new Error("HTTP "+resp.status);
    setSyncPill("saved");
  }catch(e){
    setSyncPill(navigator.onLine===false?"offline":"error");
  }
}
function scheduleCloudSync(){
  if(suppressSync||!session||!supabaseConfigured())return;
  setSyncPill("syncing");
  clearTimeout(syncTimer);
  syncTimer=setTimeout(cloudPushState,900);
}
/* On login: cloud wins if newer, else push local up. Applies immediately. */
async function syncOnLogin(){
  if(!session||!supabaseConfigured())return;
  setSyncPill("syncing");
  try{
    if(!(await ensureFreshSession())){setSyncPill("error");return;}
    var row=await cloudFetchState();
    var localAt=state.updatedAt||"";
    if(row&&row.data&&row.data.version===1&&(row.updated_at||"")>localAt){
      var pin=state.pinHash;
      suppressSync=true;
      state=ensureCompat(row.data);
      if(!state.pinHash&&pin)state.pinHash=pin;
      persistLocal(); suppressSync=false;
      setSyncPill("saved");
      toast("Company data restored from cloud ☁");
    }else{
      await cloudPushState();
    }
    render();
  }catch(e){
    setSyncPill(navigator.onLine===false?"offline":"error");
    toast("Cloud sync failed: "+e.message+" — local data is safe.","warn");
  }
}
function companySummary(){
  var k=kpis();
  return "Company: "+state.settings.companyName+" · Founder: "+state.settings.founderName
    +" · "+k.total+" AI employees, 8 departments · Tasks: "+k.pendingTasks+" pending, "+k.doneTasks+" completed, "+k.delayed+" delayed"
    +" · Orders: "+state.orders.length+" · Active projects: "+k.activeProjects
    +" · Approvals awaiting founder: "+k.awaiting
    +" · Revenue "+money(k.revenue)+", expenses "+money(k.expenses)
    +" · Departments: Website Development, Research & Innovation, Order & Sales, Quality Assurance, Marketing, Customer Support, Finance, Human Resources.";
}
/* Real LLM execution through the Cloudflare Worker. Throws honest errors. */
async function backendExecute(role,prompt,context,employee){
  if(!llmConnected())throw new Error("LLM backend not connected (login + backend URL required).");
  if(!(await ensureFreshSession()))throw new Error("Session expired — log in again.");
  var resp;
  try{
    resp=await fetch(backendUrl()+"/api/agents/execute",{
      method:"POST",signal:AbortSignal.timeout(50000),
      headers:{"Content-Type":"application/json","Authorization":"Bearer "+session.access_token},
      body:JSON.stringify({role:role,task:prompt,prompt:prompt,context:context||companySummary(),
        employee:employee||{name:role==="ceo"?"AI CEO":role,title:role==="ceo"?"AI CEO":role}})});
  }catch(e){throw new Error("Could not reach backend ("+e.message+").");}
  var data=null; try{data=await resp.json();}catch(e){}
  if(!resp.ok){
    var msg=(data&&(data.message||data.error))||("HTTP "+resp.status);
    if(resp.status===501)msg="Backend not configured yet — missing: "+((data&&data.missing)||[]).join(", ");
    if(resp.status===429||/quota|rate/i.test(msg))msg="AI quota/rate limit reached — wait for reset or use the local planner. ("+msg+")";
    throw new Error(msg);
  }
  if(!data||!data.output)throw new Error("Backend returned an empty result.");
  return data; /* {output, model, usage} */
}
function assignForDept(dept){
  var pool=state.employees.filter(function(e){return e.department===dept&&e.status!=="Paused";});
  return pool.filter(function(e){return /Manager$/.test(e.title);})[0]||pool[0]||empByTitle("AI CEO");
}

/* ================= Task engine ================= */
function createTask(opts){
  var t={id:uid("TSK","task"),title:opts.title,description:opts.description||"",department:opts.department||"",
    assigneeId:opts.assigneeId||null,assigneeName:opts.assigneeName||"Unassigned",status:"Pending",
    deadline:opts.deadline||"",projectId:opts.projectId||null,orderId:opts.orderId||null,planId:opts.planId||null,
    artifact:"",createdAt:nowISO(),completedAt:""};
  state.tasks.unshift(t); return t;
}
function taskArtifact(task){
  return "# Task Output — "+task.id+"\nTitle: "+task.title+"\nDepartment: "+task.department
    +"\nAssignee: "+task.assigneeName+"\nGenerated: "+fmtDate(nowISO())+" by the local engine (LLM not connected)\n\n"
    +"## Brief\n"+(task.description||task.title)+"\n\n"
    +"## Work completed locally\n"
    +"- Reviewed the brief and department responsibilities.\n"
    +"- Prepared this structured work product for founder/manager review.\n"
    +"- No external action taken: nothing emailed, published, deployed or charged.\n\n"
    +"## Deliverable summary\n"
    +"The "+task.department+" workstream for \""+task.title+"\" is documented and ready for the next handoff. "
    +"Connect an LLM backend in Settings to upgrade this template output into true agent-generated work.\n\n"
    +"## Next step\nManager review, then founder approval if the next action is sensitive (delivery, invoice sending, publishing).";
}
async function executeTask(task,forceLocal){
  if(task.status==="Completed") return task;
  var emp=task.assigneeId?empById(task.assigneeId):null;
  if(emp&&emp.status==="Paused"){toast(emp.name+" is paused — task stays pending.","warn");return task;}
  task.status="Running";
  if(emp){emp.status="Working";emp.currentTask=task.title;}
  save(); render();
  if(!forceLocal&&llmConnected()){
    try{
      var res=await backendExecute("employee",
        "Execute this company task and produce the finished work artifact (ready for founder/manager review).\n\nTask: "+task.title+"\nDepartment: "+task.department+"\nBrief: "+(task.description||task.title),
        companySummary(),
        emp?{id:emp.id,name:emp.name,title:emp.title,responsibilities:emp.responsibilities}:null);
      task.artifact="# Task Output — "+task.id+"\nTitle: "+task.title+"\nDepartment: "+task.department
        +"\nAssignee: "+task.assigneeName+"\nGenerated: "+fmtDate(nowISO())+" by LLM ("+(res.model||"backend model")+") via ApexOS backend\n\n"+res.output;
    }catch(err){
      task.status="Error";
      if(emp){emp.status="Idle";emp.currentTask="";}
      audit(task.assigneeName,"Task execution failed",task.id+" — "+err.message);
      save(); render();
      toast("AI execution failed: "+err.message+" Use 'Run locally' on the task for the local engine.","err");
      return task;
    }
  }else{
    await delay(650);
    task.artifact=taskArtifact(task);
  }
  task.status="Completed"; task.completedAt=nowISO();
  if(emp){emp.status="Idle";emp.currentTask="";emp.history.unshift({taskId:task.id,title:task.title,result:"Completed",at:task.completedAt});recomputePerformance(emp);}
  audit(task.assigneeName,"Task completed",task.id+" — "+task.title);
  save(); render();
  return task;
}
function requestApproval(type,title,detail,refId){
  var a={id:uid("APR","approval"),type:type,title:title,detail:detail||"",refId:refId||"",status:"Pending",at:nowISO(),decidedAt:"",note:""};
  state.approvals.unshift(a);
  var ceo=empByTitle("AI CEO");
  sendMessage(ceo?ceo.name+" (AI CEO)":"AI CEO","Founder "+state.settings.founderName,
    "Approval needed: "+title,detail+"\n\nApprove or reject this in the approval queue. Nothing proceeds without your decision.",
    "Sensitive step reached: "+type,"Approval request "+a.id+" created");
  audit("AI CEO","Approval requested",a.id+" — "+title);
  return a;
}

/* ================= Website order pipeline ================= */
var PIPELINE=[
  "Intake summary","Research brief","Structure & design spec","Development plan",
  "Generated website HTML","Database & API spec","QA checks on generated HTML",
  "CTO review checklist","CEO review summary","Founder approval gate","Delivery package"];
function orderProgress(order){
  var p=state.projects.filter(function(x){return x.orderId===order.id;})[0];
  if(p){var done=p.steps.filter(function(s){return s.status==="Completed";}).length;return Math.round(done/p.steps.length*100);}
  var stages=["Pending","Under Review","Approved","In Progress","Testing","Awaiting Approval","Delivered"];
  var i=stages.indexOf(order.status); return i<0?0:Math.round(i/(stages.length-1)*100);
}
function projectForOrder(orderId){return state.projects.filter(function(p){return p.orderId===orderId;})[0]||null;}
function createProjectFromOrder(order){
  var parsed=parseRequirements(order.requirements);
  var biz=order.businessName||parsed.businessName||order.customer;
  var project={id:uid("PRJ","project"),orderId:order.id,name:biz+" Website",businessName:biz,
    industry:order.industry||parsed.industry||"local business",
    services:(order.services?order.services.split(",").map(function(s){return s.trim();}).filter(Boolean):parsed.services),
    color:order.color||parsed.color||"",city:parsed.city||"",phone:parsed.phone||"",
    status:"In Progress",createdAt:nowISO(),founderApproved:false,
    steps:PIPELINE.map(function(t,i){return {n:i+1,title:t,status:"Pending",artifact:"",at:""};})};
  state.projects.unshift(project);
  order.projectId=project.id; order.status="In Progress";
  var ceo=empByTitle("AI CEO"), devMgr=empByTitle("Development Manager");
  sendMessage(ceo?ceo.name+" (AI CEO)":"AI CEO",devMgr?devMgr.name:"Development Manager",
    "New website project: "+project.name,
    "Order "+order.id+" for "+order.customer+" has been converted to project "+project.id+". Run the 11-step pipeline; founder approval is required before delivery.",
    "Order "+order.id+" requirements","Project "+project.id+" created with 11 pipeline steps");
  audit("Founder","Project created",project.id+" from order "+order.id);
  return project;
}
function stepArtifact(project,step,order){
  var req=order?order.requirements:"";
  switch(step.n){
    case 1: return "# Intake Summary — "+project.name+"\nCustomer: "+(order?order.customer:"—")+"\nBusiness: "+project.businessName+"\nIndustry: "+project.industry+"\nBudget: "+(order?money(order.budget):"—")+"\nDeadline: "+(order&&order.deadline?order.deadline:"Not set")+"\nPayment status: "+(order?order.paymentStatus:"—")+"\n\n## Requirements (as given)\n"+req+"\n\n## Reference notes\n"+(order&&order.referenceNotes?order.referenceNotes:"None provided.");
    case 2: return "# Research Brief — "+project.businessName+"\nIndustry: "+project.industry+"\n\n## What customers in this industry expect\n- Clear services list with honest pricing signals\n- Fast mobile loading and tap-to-call contact\n- Trust signals: about section, location, real contact details\n\n## Positioning\n"+project.businessName+" should lead with its strongest services ("+(project.services.join(", ")||"core services")+") and a simple contact path.\n\n## Notes\nGenerated locally from the order requirements. Add competitor URLs in the Research tab for a deeper brief — no web research was performed by the local engine.";
    case 3: return "# Structure & Design Spec — "+project.name+"\n\n## Pages/sections (single-page site)\n1. Sticky header — logo + Services / About / Contact\n2. Hero — business name, one-line promise, contact CTA\n3. Services grid — "+(project.services.length||4)+" service cards\n4. About — story, service list, trust points\n5. Contact — phone/WhatsApp CTA, service area\n6. Footer\n\n## Design\n- Brand colour: "+resolveColor(project.color)+" ("+(project.color||"default emerald")+")\n- Typography: system sans, large hero heading\n- Mobile-first responsive layout, meta viewport included";
    case 4: return "# Development Plan — "+project.name+"\n\n1. Generate semantic HTML5 single file (inline CSS, zero dependencies)\n2. Sections: header, hero, services, about, contact, footer\n3. SEO: title + meta description from business details\n4. Accessibility: single H1, alt text policy, lang attribute\n5. QA: run ApexOS QA checker on the generated HTML\n6. Delivery: downloadable index.html + GitHub Pages deploy instructions (founder publishes)";
    case 5: return generateWebsite({businessName:project.businessName,industry:project.industry,services:project.services,color:project.color,city:project.city,phone:project.phone});
    case 6: return "# Database & API Spec — "+project.name+"\n\nPhase 1 site is a static single file: no database or API required.\n\n## If the client later needs dynamic features\n- Leads table: id, name, phone, message, created_at (Supabase Postgres)\n- POST /api/leads — validate + insert lead, notify founder (requires backend)\n- Admin view behind Supabase Auth with row-level security\n\nNo backend has been created or connected by ApexOS. This is a specification only.";
    case 7: {
      var htmlStep=project.steps[4];
      if(!htmlStep.artifact) return "";
      var qa=qaCheck(htmlStep.artifact);
      return "# QA Report — "+project.name+"\nScore: "+qa.score+"% ("+qa.passed+"/"+qa.total+" checks passed)\n\n"
        +qa.checks.map(function(c){return (c.pass?"✅ PASS":"❌ FAIL")+" — "+c.label+(c.detail?" ("+c.detail+")":"");}).join("\n")
        +"\n\nChecked locally against the generated HTML artifact. Visual/device testing still needs a human pass on a real phone.";
    }
    case 8: {
      var qaStep=project.steps[6];
      var qa2=project.steps[4].artifact?qaCheck(project.steps[4].artifact):null;
      return "# CTO Review Checklist — "+project.name+"\n\n"
        +"- ["+(qa2&&qa2.allPass?"x":" ")+"] QA checker fully passing"+(qa2?" ("+qa2.passed+"/"+qa2.total+")":"")+"\n"
        +"- [x] Single-file static site, no external dependencies to break\n"
        +"- [x] No credentials, trackers or third-party scripts embedded\n"
        +"- [ ] Founder to verify phone number and business details before publish\n"
        +"- [ ] Founder publishes manually (GitHub Pages / Netlify) — ApexOS does not deploy\n\n"
        +(qaStep.artifact?"QA artifact on file.":"QA step not run yet — run step 7 first for a complete review.");
    }
    case 9: return "# CEO Review Summary — "+project.name+"\n\nProject "+project.id+" for "+(order?order.customer:"the customer")+" has completed intake, research, design spec, development plan, website generation, DB/API spec, QA and CTO review.\n\nBudget: "+(order?money(order.budget):"—")+" · Payment: "+(order?order.paymentStatus:"—")+"\n\nRecommendation: request founder approval. On approval, prepare the delivery package (downloadable HTML + deploy instructions). The site is NOT live until the founder publishes it.";
    case 11: return "# Delivery Package — "+project.name+"\n\nContents:\n1. index.html — the generated website (download from Development tab or below)\n2. Deploy instructions (below)\n\n"+deployInstructions(project.businessName)+"\n\nStatus: pending founder publish. ApexOS has not deployed this site or emailed the client.";
    default: return "";
  }
}
async function runStep(project,stepN){
  var step=project.steps[stepN-1];
  if(!step||step.status==="Completed") return;
  var order=state.orders.filter(function(o){return o.id===project.orderId;})[0]||null;
  if(stepN===10){
    step.status="Awaiting Approval";
    if(order) order.status="Awaiting Approval";
    var existing=state.approvals.filter(function(a){return a.refId===project.id&&a.type==="delivery"&&a.status==="Pending";})[0];
    if(!existing) requestApproval("delivery","Deliver "+project.name,"CEO review is complete. Approve to unlock the delivery package for order "+(order?order.id:"")+". The site will still need manual publishing by you.",project.id);
    audit("AI CEO","Founder approval gate reached",project.id);
    save(); render(); toast("Founder approval requested for "+project.name+".","warn"); return;
  }
  if(stepN===11&&!project.founderApproved){toast("Founder approval (step 10) is required before the delivery package.","warn");return;}
  if(stepN===7&&!project.steps[4].artifact){toast("Generate the website (step 5) before running QA.","warn");return;}
  step.status="Running"; save(); render();
  await delay(550);
  var artifact=stepArtifact(project,step,order);
  if(!artifact){step.status="Pending";save();render();toast("Step could not produce an artifact yet.","err");return;}
  step.artifact=artifact; step.status="Completed"; step.at=nowISO();
  var owners={1:"Order Manager",2:"Research Manager",3:"Frontend Team Leader",4:"Development Manager",5:"UI Developer",6:"Backend Team Leader",7:"QA Manager",8:"Chief Technology Officer (CTO)",9:"AI CEO",11:"Order Manager"};
  var owner=empByTitle(owners[stepN]||"AI CEO");
  if(owner){owner.history.unshift({taskId:project.id+"-S"+stepN,title:project.name+": "+step.title,result:"Completed",at:step.at});recomputePerformance(owner);}
  sendMessage(owner?owner.name:owners[stepN],"AI CEO","Pipeline step complete: "+step.title+" ("+project.name+")",
    "Step "+stepN+" of 11 for "+project.id+" is complete and its artifact is stored in the project.",
    "Pipeline step "+stepN,"Artifact stored ("+artifact.length+" chars)");
  audit(owner?owner.name:"Engine","Pipeline step completed",project.id+" step "+stepN+": "+step.title);
  if(order&&stepN>=7&&order.status==="In Progress") order.status="Testing";
  save(); render();
}
async function runPipeline(project){
  for(var i=1;i<=11;i++){
    var step=project.steps[i-1];
    if(step.status==="Completed") continue;
    if(i===10){await runStep(project,10);break;}
    if(i===11&&!project.founderApproved) break;
    await runStep(project,i);
    if(project.steps[i-1].status!=="Completed") break;
  }
  toast("Pipeline run finished for "+project.name+".");
}
function decideApproval(approval,approved,note){
  approval.status=approved?"Approved":"Rejected"; approval.decidedAt=nowISO(); approval.note=note||"";
  audit("Founder","Approval "+approval.status.toLowerCase(),approval.id+" — "+approval.title+(note?" · "+note:""));
  if(approval.type==="delivery"){
    var project=state.projects.filter(function(p){return p.id===approval.refId;})[0];
    var order=project?state.orders.filter(function(o){return o.id===project.orderId;})[0]:null;
    if(project){
      var gate=project.steps[9];
      if(approved){project.founderApproved=true;gate.status="Completed";gate.at=nowISO();
        gate.artifact="# Founder Approval\nApproved by Founder "+state.settings.founderName+" on "+fmtDate(nowISO())+".\nDelivery package (step 11) is now unlocked. Publishing remains a manual founder action.";}
      else{gate.status="Pending";project.founderApproved=false;
        gate.artifact="# Founder Rejection\nRejected on "+fmtDate(nowISO())+(note?". Note: "+note:"")+"\nProject returned to In Progress for rework.";
        if(order){order.status="In Progress";order.rejectionNote=note||"";}}
    }
  }
  save(); render();
  toast("Approval "+approval.status.toLowerCase()+": "+approval.title,approved?"":"warn");
}


/* ================= Navigation & rendering ================= */
var TABS=[
  ["overview","Overview","◈","Founder command center"],
  ["ceo","AI CEO","♛","Local planner & executive console"],
  ["messages","Messages","✉","Company inbox & handoffs"],
  ["employees","Employees","👥","AI workforce roster"],
  ["departments","Departments","🏢","Organisation structure"],
  ["projects","Projects","▦","Project pipelines & artifacts"],
  ["orders","Orders","🧾","Client orders & delivery"],
  ["research","Research","🔬","Briefs & knowledge base"],
  ["development","Development","💻","Pipeline board & site preview"],
  ["qa","Quality Assurance","✓","Website QA checker"],
  ["marketing","Marketing","📣","SEO & campaign generator"],
  ["finance","Finance","₹","Ledger, invoices & quotations"],
  ["customers","Customers","🤝","Customer records"],
  ["reports","Reports","📊","Executive reports & audit log"],
  ["settings","Company Settings","⚙","Backend, data & security"]
];
var currentTab="overview";
var ui={empSearch:"",empDept:"",empStatus:"",selectedProject:"",selectedOrder:"",msgFilter:"",ceoFallbackObjective:"",ceoFallbackError:""};

function kpis(){
  var emps=state.employees;
  return {
    total:emps.length,
    active:emps.filter(function(e){return e.status!=="Paused";}).length,
    working:emps.filter(function(e){return e.status==="Working";}).length,
    pendingTasks:state.tasks.filter(function(t){return t.status==="Pending"||t.status==="Running";}).length,
    doneTasks:state.tasks.filter(function(t){return t.status==="Completed";}).length,
    delayed:state.tasks.filter(function(t){return isDelayed(t);}).length,
    activeProjects:state.projects.filter(function(p){return p.status!=="Delivered";}).length,
    newOrders:state.orders.filter(function(o){return o.status==="Pending";}).length,
    awaiting:state.approvals.filter(function(a){return a.status==="Pending";}).length,
    revenue:state.ledger.filter(function(l){return l.type==="revenue";}).reduce(function(a,l){return a+Number(l.amount||0);},0),
    expenses:state.ledger.filter(function(l){return l.type==="expense";}).reduce(function(a,l){return a+Number(l.amount||0);},0)
  };
}
function deptStats(){
  return DEPARTMENTS.slice(1).map(function(d){
    var emps=state.employees.filter(function(e){return e.department===d;});
    var tasks=state.tasks.filter(function(t){return t.department===d;});
    var done=tasks.filter(function(t){return t.status==="Completed";}).length;
    var pipeDone=0;
    state.projects.forEach(function(p){pipeDone+=p.steps.filter(function(s){return s.status==="Completed";}).length;});
    return {dept:d,headcount:emps.length,done:done,pending:tasks.length-done,
      pct:tasks.length?Math.round(done/tasks.length*100):0};
  });
}
function approvalQueueHTML(){
  var pending=state.approvals.filter(function(a){return a.status==="Pending";});
  if(!pending.length) return emptyState("No pending approvals","Sensitive actions (delivery, invoice sending, publishing) will appear here for your decision.");
  return '<div class="stack">'+pending.map(function(a){
    return '<div class="list-item"><div class="row-between"><h4>'+esc(a.title)+'</h4>'+badgeFor("Awaiting Approval")+'</div>'
      +'<p class="small muted">'+esc(a.detail)+'</p><p class="fineprint">'+a.id+" · "+esc(a.type)+" · "+fmtDate(a.at)+'</p>'
      +'<div class="btn-row"><button class="btn btn-primary btn-sm" data-action="approve" data-id="'+a.id+'">Approve</button>'
      +'<button class="btn btn-danger btn-sm" data-action="reject" data-id="'+a.id+'">Reject</button></div></div>';
  }).join("")+"</div>";
}
function taskListHTML(tasks,limit){
  if(!tasks.length) return emptyState("No tasks yet","Tasks appear here when the CEO planner, an order pipeline, or you create them.");
  return '<div class="table-wrap"><table><thead><tr><th>Task</th><th>Assignee</th><th>Dept</th><th>Deadline</th><th>Status</th><th></th></tr></thead><tbody>'
    +tasks.slice(0,limit||50).map(function(t){
      return "<tr><td><strong>"+esc(t.title)+"</strong><br><span class='fineprint'>"+t.id+"</span></td><td>"+esc(t.assigneeName)+"</td><td>"+esc(t.department)+"</td><td>"
        +(t.deadline?esc(t.deadline)+(isDelayed(t)?' <span class="badge badge-red">Delayed</span>':""):"—")+"</td><td>"+badgeFor(t.status)+"</td><td>"
        +(t.status!=="Completed"?'<button class="btn btn-sm" data-action="run-task" data-id="'+t.id+'">Execute</button>':"")
        +(t.status==="Error"?' <button class="btn btn-sm btn-ghost" data-action="run-task-local" data-id="'+t.id+'">Run locally</button>':"")
        +(t.artifact?' <button class="btn btn-sm btn-ghost" data-action="view-task" data-id="'+t.id+'">Output</button>':"")
        +"</td></tr>";
    }).join("")+"</tbody></table></div>";
}

function viewOverview(){
  var k=kpis();
  var cards=[
    ["Total employees",k.total,"8 departments + executives"],["Active employees",k.active,k.working+" working right now"],
    ["Pending tasks",k.pendingTasks,k.delayed+" delayed"],["Completed tasks",k.doneTasks,"With stored output artifacts"],
    ["Active projects",k.activeProjects,"Website pipelines"],["New orders",k.newOrders,state.orders.length+" total orders"],
    ["Awaiting approval",k.awaiting,"Founder decisions needed"],["Revenue",money(k.revenue),"From finance ledger"],
    ["Expenses",money(k.expenses),"Net "+money(k.revenue-k.expenses)]
  ].map(function(c){return '<div class="panel kpi"><div class="kpi-label">'+c[0]+'</div><div class="kpi-value">'+c[1]+'</div><div class="kpi-sub">'+c[2]+"</div></div>";}).join("");
  var bars=deptStats().map(function(d){
    return '<div class="bar-row"><span>'+esc(d.dept)+'</span><div class="bar-track"><div class="bar-fill" style="width:'+d.pct+'%"></div></div><span class="muted">'+d.done+"/"+(d.done+d.pending)+" tasks</span></div>";
  }).join("");
  var activity=state.audit.length
    ? '<div class="stack">'+state.audit.slice(0,8).map(function(a){return '<div class="list-item"><strong>'+esc(a.action)+'</strong> <span class="muted small">by '+esc(a.actor)+"</span><br><span class='small muted'>"+esc(a.detail)+'</span><br><span class="fineprint">'+fmtDate(a.at)+"</span></div>";}).join("")+"</div>"
    : emptyState("No activity yet","This is a fresh company. Create an order or give the AI CEO an objective — real events will appear here.");
  return '<div class="grid grid-kpi">'+cards+"</div>"
    +'<div class="grid grid-2" style="margin-top:16px"><div class="panel"><h3>Department performance</h3><p class="small muted">Completed vs total tasks per department, from real task data.</p>'+bars+"</div>"
    +'<div class="panel"><h3>Approval queue</h3><p class="small muted">Nothing sensitive proceeds without you.</p>'+approvalQueueHTML()+"</div></div>"
    +'<div class="section-head"><h3>Recent activity</h3></div>'+activity;
}

function ceoReport(){
  var k=kpis();
  var delayed=state.tasks.filter(function(t){return isDelayed(t);});
  var recs=[];
  if(k.awaiting) recs.push(k.awaiting+" approval(s) are waiting for your decision — delivery and invoicing are blocked until you decide.");
  if(delayed.length) recs.push(delayed.length+" task(s) are past deadline. Reassign or extend deadlines from the task list.");
  if(!state.orders.length) recs.push("No orders yet. Create the first client order to start the website pipeline.");
  if(state.orders.some(function(o){return o.paymentStatus!=="Paid"&&o.status==="Delivered";})) recs.push("A delivered order is not fully paid — follow up on payment before new work for that client.");
  if(k.expenses>k.revenue&&k.expenses>0) recs.push("Expenses exceed revenue so far ("+money(k.expenses)+" vs "+money(k.revenue)+"). Review the finance ledger.");
  if(!backendUrl()) recs.push("Backend not connected: agents run on the local rule-based engine. Add a backend URL in Settings for true AI agents.");
  if(!recs.length) recs.push("Operations look healthy. Keep the pipeline moving and review approvals daily.");
  return {k:k,delayed:delayed,recs:recs};
}
function viewCEO(){
  var r=ceoReport(),k=r.k;
  var plans=state.tasks.filter(function(t){return t.planId;});
  var planIds=[]; plans.forEach(function(t){if(planIds.indexOf(t.planId)===-1)planIds.push(t.planId);});
  var planHTML=planIds.length?planIds.slice(0,3).map(function(pid){
    var ts=state.tasks.filter(function(t){return t.planId===pid;});
    var done=ts.filter(function(t){return t.status==="Completed";}).length;
    return '<div class="list-item"><div class="row-between"><h4>Plan '+pid+" — "+done+"/"+ts.length+' tasks complete</h4>'
      +'<button class="btn btn-primary btn-sm" data-action="execute-plan" data-id="'+pid+'">Execute plan</button></div>'
      +taskListHTML(ts)+"</div>";
  }).join(""):emptyState("No plans yet","Enter a founder objective above and the local planner will build a department plan.");
  var llm=llmConnected();
  var fallbackHTML=(ui.ceoFallbackObjective||state.ceoLastError)
    ?'<div class="panel" style="border-color:rgba(245,158,11,.5)"><h3>AI CEO could not run</h3><p class="small muted">'+esc(ui.ceoFallbackError||state.ceoLastError||"")+'</p><div class="btn-row"><button class="btn btn-primary" data-action="ceo-local-fallback">Use local planner instead (labelled)</button></div></div>'
    :"";
  var ceoPlansHTML=(state.ceoPlans&&state.ceoPlans.length)
    ?'<div class="section-head"><h3>CEO plan artifacts (LLM)</h3></div><div class="stack">'
      +state.ceoPlans.slice(0,3).map(function(cp){return '<div class="list-item"><strong>'+esc(cp.id)+" — "+esc(cp.objective.slice(0,90))+'</strong> <span class="muted small">'+fmtDate(cp.at)+" · "+esc(cp.model||"")+'</span><details><summary class="small">View plan</summary><pre class="artifact">'+esc(cp.plan)+"</pre></details></div>";}).join("")
      +"</div>":"";
  return fallbackHTML+'<div class="panel"><h3>AI CEO console '+(llm?'<span class="badge badge-green">LLM connected</span>':'<span class="badge badge-amber">Local planner (Phase 1)</span>')+'</h3>'
    +'<p class="small muted">'+(llm
      ?"AI CEO · LLM connected — objectives go to the real LLM through your Cloudflare Worker; the plan artifact and department tasks come from its response. Sensitive steps still need your approval."
      :"Local planner — connect LLM backend in Settings for true AI agents. The planner matches your objective to departments, assigns available (non-paused) employees, sends hierarchy messages, and requests approval for sensitive steps.")+'</p>'
    +'<form id="ceoForm"><div class="field"><label for="ceoObjective">Founder objective / order brief</label>'
    +'<textarea id="ceoObjective" required placeholder="e.g. Build a website for Sharma Electronics, market the launch on social media, and prepare an invoice"></textarea></div>'
    +'<div class="btn-row"><button class="btn btn-primary" type="submit">'+(llm?"Ask AI CEO (LLM)":"Create plan")+'</button></div></form></div>'
    +ceoPlansHTML
    +'<div class="section-head"><h3>Plans</h3></div><div class="stack">'+planHTML+"</div>"
    +'<div class="grid grid-2" style="margin-top:16px"><div class="panel"><h3>Daily executive report</h3>'
    +'<dl class="kv"><dt>Employees</dt><dd>'+k.total+" total · "+k.active+" active · "+k.working+' working</dd>'
    +"<dt>Tasks</dt><dd>"+k.pendingTasks+" pending · "+k.doneTasks+" completed · "+k.delayed+' delayed</dd>'
    +"<dt>Projects / orders</dt><dd>"+k.activeProjects+" active projects · "+state.orders.length+" orders ("+k.newOrders+' new)</dd>'
    +"<dt>Approvals</dt><dd>"+k.awaiting+' awaiting founder decision</dd>'
    +"<dt>Money</dt><dd>Revenue "+money(k.revenue)+" · Expenses "+money(k.expenses)+" · Net "+money(k.revenue-k.expenses)+"</dd></dl>"
    +"<h4>Delayed tasks</h4>"+(r.delayed.length?taskListHTML(r.delayed):'<p class="small muted">None. Tasks past their deadline will be flagged here.</p>')
    +"<h4>Recommendations (rule-based)</h4><ul>"+r.recs.map(function(x){return "<li>"+esc(x)+"</li>";}).join("")+"</ul></div>"
    +'<div class="panel"><h3>Approval queue</h3>'+approvalQueueHTML()+"</div></div>";
}

function viewMessages(){
  var list=state.messages;
  return '<div class="panel"><h3>Send a message</h3><p class="small muted">Messaging the CEO or a department creates a real task and a labelled local-planner acknowledgement.</p>'
    +'<form id="msgForm"><div class="form-grid"><div class="field"><label>To</label><select id="msgTo"><option>AI CEO</option>'
    +DEPARTMENTS.slice(1).map(function(d){return "<option>"+esc(d)+"</option>";}).join("")+"</select></div>"
    +'<div class="field span2"><label>Subject</label><input id="msgSubject" required placeholder="What do you need?"></div></div>'
    +'<div class="field" style="margin-top:12px"><label>Message</label><textarea id="msgBody" required></textarea></div>'
    +'<div class="btn-row"><button class="btn btn-primary" type="submit">Send &amp; create task</button></div></form></div>'
    +'<div class="section-head"><h3>Inbox ('+list.length+")</h3></div>"
    +(list.length?'<div class="stack">'+list.map(function(m){
      return '<div class="list-item"><div class="row-between"><h4>'+esc(m.subject)+'</h4><span class="fineprint">'+fmtDate(m.at)+"</span></div>"
      +'<p class="small muted">From <strong>'+esc(m.from)+"</strong> → "+esc(m.to)+" · "+m.id+"</p>"
      +'<p class="small" style="white-space:pre-wrap">'+esc(m.body)+"</p>"
      +(m.input||m.output?'<p class="fineprint">Input: '+esc(m.input||"—")+"<br>Output: "+esc(m.output||"—")+"</p>":"")+"</div>";
    }).join("")+"</div>":emptyState("Inbox empty","Company handoffs and CEO messages will appear here."));
}

function employeeCard(e){
  return '<div class="panel emp-card"><div class="avatar'+(e.department==="Executive Office"?" amber":"")+'">'+esc(e.avatar)+"</div>"
    +'<div style="flex:1;min-width:0"><div class="row-between"><h4>'+esc(e.name)+"</h4>"+badgeFor(e.status)+"</div>"
    +"<p><strong>"+esc(e.title)+"</strong> · "+esc(e.department)+"</p>"
    +"<p>"+e.id+" · Reports to "+esc(e.manager)+" · Performance "+e.performanceScore+"%</p>"
    +(e.currentTask?'<p>Working on: '+esc(e.currentTask)+"</p>":"")
    +'<div class="btn-row"><button class="btn btn-sm" data-action="emp-profile" data-id="'+e.id+'">Profile</button>'
    +'<button class="btn btn-sm" data-action="emp-assign" data-id="'+e.id+'">Assign task</button>'
    +(e.status==="Paused"
      ?'<button class="btn btn-sm btn-primary" data-action="emp-activate" data-id="'+e.id+'">Activate</button>'
      :'<button class="btn btn-sm btn-amber" data-action="emp-pause" data-id="'+e.id+'">Pause</button>')
    +"</div></div></div>";
}
function viewEmployees(){
  var filtered=state.employees.filter(function(e){
    if(ui.empDept&&e.department!==ui.empDept) return false;
    if(ui.empStatus&&e.status!==ui.empStatus) return false;
    if(ui.empSearch){var q=ui.empSearch.toLowerCase();
      if((e.name+" "+e.title+" "+e.department+" "+e.id).toLowerCase().indexOf(q)===-1) return false;}
    return true;
  });
  return '<div class="toolbar"><input id="empSearch" type="search" placeholder="Search name, title, ID…" value="'+esc(ui.empSearch)+'">'
    +'<select id="empDept"><option value="">All departments</option>'+DEPARTMENTS.map(function(d){return '<option'+(ui.empDept===d?" selected":"")+">"+esc(d)+"</option>";}).join("")+"</select>"
    +'<select id="empStatus"><option value="">All statuses</option>'+["Active","Idle","Working","Waiting for Approval","Error","Paused"].map(function(s){return '<option'+(ui.empStatus===s?" selected":"")+">"+s+"</option>";}).join("")+"</select>"
    +'<button class="btn btn-primary" data-action="emp-add">+ Add employee</button></div>'
    +'<p class="small muted">Showing '+filtered.length+" of "+state.employees.length+' employees. Model for all: '+MODEL_LABEL+". Paused employees receive no new tasks.</p>"
    +(filtered.length?'<div class="grid grid-3">'+filtered.map(employeeCard).join("")+"</div>"
      :emptyState("No employees match","Try clearing the search or filters."));
}
function viewDepartments(){
  return '<div class="grid grid-2">'+DEPARTMENTS.map(function(d){
    var emps=state.employees.filter(function(e){return e.department===d;});
    var mgr=emps.filter(function(e){return /Manager$/.test(e.title)||/Chief|CEO/.test(e.title);})[0];
    var tasks=state.tasks.filter(function(t){return t.department===d;});
    var done=tasks.filter(function(t){return t.status==="Completed";}).length;
    return '<div class="panel"><div class="row-between"><h3>'+esc(d)+'</h3><span class="badge">'+emps.length+" people</span></div>"
      +'<p class="small muted">Head: '+(mgr?esc(mgr.name)+" ("+esc(mgr.title)+")":"—")+" · Tasks: "+done+"/"+tasks.length+' completed</p>'
      +'<div class="progress"><div style="width:'+(tasks.length?Math.round(done/tasks.length*100):0)+'%"></div></div>'
      +"<ul class='small'>"+emps.map(function(e){return "<li><strong>"+esc(e.name)+"</strong> — "+esc(e.title)+" "+badgeFor(e.status)+"</li>";}).join("")+"</ul></div>";
  }).join("")+"</div>";
}


function pipelineHTML(project,interactive){
  return project.steps.map(function(s){
    return '<div class="step '+(s.status==="Completed"?"done":s.status==="Running"?"running":"")+'"><div class="step-num">'+(s.status==="Completed"?"✓":s.n)+"</div>"
      +'<div class="step-body"><div class="row-between"><h4>'+s.n+". "+esc(s.title)+"</h4>"+badgeFor(s.status)+"</div>"
      +(s.at?'<p class="fineprint">Completed '+fmtDate(s.at)+"</p>":"")
      +(interactive?'<div class="btn-row">'
        +(s.status!=="Completed"?'<button class="btn btn-sm '+(s.n===10?"btn-amber":"btn-primary")+'" data-action="run-step" data-id="'+project.id+'" data-step="'+s.n+'">'+(s.n===10?"Request founder approval":"Execute step")+"</button>":"")
        +(s.artifact?'<button class="btn btn-sm" data-action="view-artifact" data-id="'+project.id+'" data-step="'+s.n+'">View artifact</button>':"")
        +(s.n===5&&s.artifact?'<button class="btn btn-sm" data-action="download-site" data-id="'+project.id+'">Download HTML</button>':"")
        +(s.n===11&&s.artifact?'<button class="btn btn-sm" data-action="download-delivery" data-id="'+project.id+'">Download delivery pack</button>':"")
        +"</div>":"")
      +"</div></div>";
  }).join("");
}
function projectDetailHTML(project){
  var order=state.orders.filter(function(o){return o.id===project.orderId;})[0];
  var done=project.steps.filter(function(s){return s.status==="Completed";}).length;
  var canDeliver=project.founderApproved&&project.steps[10].status==="Completed"&&order&&order.status!=="Delivered";
  return '<div class="panel"><div class="row-between"><div><h3>'+esc(project.name)+'</h3><p class="small muted">'+project.id+" · Order "+project.orderId+" · "+esc(project.industry)+" · "+done+'/11 steps complete</p></div>'
    +badgeFor(order?order.status:project.status)+"</div>"
    +'<div class="progress"><div style="width:'+Math.round(done/11*100)+'%"></div></div>'
    +'<div class="btn-row"><button class="btn btn-primary" data-action="run-pipeline" data-id="'+project.id+'">Run pipeline</button>'
    +(project.steps[4].artifact?'<button class="btn" data-action="download-site" data-id="'+project.id+'">Download website HTML</button>':"")
    +(canDeliver?'<button class="btn btn-amber" data-action="mark-delivered" data-id="'+project.id+'">Mark order Delivered (founder approved)</button>':"")
    +"</div>"+pipelineHTML(project,true)+"</div>";
}
function viewProjects(){
  if(!state.projects.length) return emptyState("No projects yet","Convert an order into a website project from the Orders tab — the 11-step pipeline will appear here.");
  var sel=state.projects.filter(function(p){return p.id===ui.selectedProject;})[0]||state.projects[0];
  return '<div class="grid grid-3">'+state.projects.map(function(p){
    var done=p.steps.filter(function(s){return s.status==="Completed";}).length;
    return '<div class="panel"><h3>'+esc(p.name)+'</h3><p class="small muted">'+p.id+" · "+esc(p.industry)+"</p>"
      +'<div class="progress"><div style="width:'+Math.round(done/11*100)+'%"></div></div>'
      +'<p class="small muted">'+done+'/11 steps · Founder approved: '+(p.founderApproved?"Yes":"No")+"</p>"
      +'<div class="btn-row"><button class="btn btn-sm" data-action="select-project" data-id="'+p.id+'">Open</button></div></div>';
  }).join("")+"</div>"
  +'<div class="section-head"><h3>Project detail</h3></div>'+projectDetailHTML(sel);
}

var ORDER_STAGES=["Pending","Under Review","Approved","In Progress","Testing","Awaiting Approval","Delivered"];
function viewOrders(){
  var form='<div class="panel"><h3>New order</h3><form id="orderForm"><div class="form-grid">'
    +'<div class="field"><label>Customer name *</label><input id="ordCustomer" required></div>'
    +'<div class="field"><label>Contact note</label><input id="ordContact" placeholder="Phone / WhatsApp / email note"></div>'
    +'<div class="field"><label>Business name</label><input id="ordBusiness" placeholder="For the generated website"></div>'
    +'<div class="field"><label>Industry</label><input id="ordIndustry" placeholder="e.g. electronics shop"></div>'
    +'<div class="field"><label>Services (comma separated)</label><input id="ordServices" placeholder="TV Repair, AC Service, Home Appliances"></div>'
    +'<div class="field"><label>Brand colour</label><input id="ordColor" placeholder="green / blue / #0f766e"></div>'
    +'<div class="field"><label>Budget (₹)</label><input id="ordBudget" type="number" min="0" step="any" value="0"></div>'
    +'<div class="field"><label>Deadline</label><input id="ordDeadline" type="date"></div>'
    +'<div class="field"><label>Payment status</label><select id="ordPayment"><option>Unpaid</option><option>Partial</option><option>Paid</option></select></div>'
    +'<div class="field"><label>Status</label><select id="ordStatus">'+ORDER_STAGES.map(function(s){return "<option>"+s+"</option>";}).join("")+"</select></div>"
    +'<div class="field span2"><label>Requirements *</label><textarea id="ordReq" required placeholder="Business: … Industry: … Services: … Color: … City: … Phone: … plus any other details"></textarea></div>'
    +'<div class="field span2"><label>Reference notes / links</label><textarea id="ordRef" placeholder="Reference sites, notes, source URLs"></textarea></div>'
    +'</div><div class="btn-row"><button class="btn btn-primary" type="submit">Create order</button></div></form></div>';
  var list=state.orders.length?'<div class="stack">'+state.orders.map(function(o){
    var p=projectForOrder(o.id);
    return '<div class="panel"><div class="row-between"><div><h3>'+esc(o.customer)+' <span class="fineprint">'+o.id+'</span></h3>'
      +'<p class="small muted">'+esc(o.businessName||"")+(o.industry?" · "+esc(o.industry):"")+" · Budget "+money(o.budget)+" · Deadline "+(o.deadline||"—")+" · "+esc(o.contactNote||"")+"</p></div>"
      +"<div>"+badgeFor(o.status)+" "+badgeFor(o.paymentStatus)+"</div></div>"
      +'<div class="progress"><div style="width:'+orderProgress(o)+'%"></div></div><p class="small muted">'+orderProgress(o)+"% complete"
      +(o.assigned&&o.assigned.length?" · Assigned: "+esc(o.assigned.join(", ")):"")
      +(o.rejectionNote?' · <span class="check-fail">Rejection note: '+esc(o.rejectionNote)+"</span>":"")+"</p>"
      +'<p class="small" style="white-space:pre-wrap">'+esc(o.requirements)+"</p>"
      +(o.quotation?'<p class="small">Quotation: subtotal '+money(o.quotation.subtotal)+" + GST "+o.quotation.gstPct+"% = <strong>"+money(o.quotation.total)+"</strong></p>":"")
      +'<div class="btn-row">'
      +(!p?'<button class="btn btn-primary btn-sm" data-action="convert-order" data-id="'+o.id+'">Convert to website project</button>'
           :'<button class="btn btn-sm" data-action="goto-project" data-id="'+p.id+'">Open project pipeline</button>')
      +'<button class="btn btn-sm" data-action="edit-order" data-id="'+o.id+'">Edit</button>'
      +'<button class="btn btn-sm" data-action="quote-order" data-id="'+o.id+'">Quotation</button>'
      +'<button class="btn btn-sm btn-danger" data-action="delete-order" data-id="'+o.id+'">Delete</button>'
      +"</div></div>";
  }).join("")+"</div>":emptyState("No orders yet","Create your first client order above, then convert it into an 11-step website project.");
  return form+'<div class="section-head"><h3>Orders ('+state.orders.length+")</h3></div>"+list;
}

function viewResearch(){
  var form='<div class="panel"><h3>New research brief</h3><p class="small muted">The local engine structures your inputs into a report. It does not browse the web — add source URLs you have checked.</p>'
    +'<form id="researchForm"><div class="form-grid">'
    +'<div class="field"><label>Topic *</label><input id="resTopic" required></div>'
    +'<div class="field"><label>Industry</label><input id="resIndustry"></div>'
    +'<div class="field span2"><label>Competitors (comma separated)</label><input id="resCompetitors" placeholder="Competitor A, Competitor B"></div>'
    +'<div class="field span2"><label>Source URLs (one per line)</label><textarea id="resSources"></textarea></div>'
    +'<div class="field span2"><label>Your notes / findings *</label><textarea id="resNotes" required placeholder="What have you observed? Prices, offers, gaps…"></textarea></div>'
    +'</div><div class="btn-row"><button class="btn btn-primary" type="submit">Generate report</button></div></form></div>';
  var list=state.research.length?'<div class="stack">'+state.research.map(function(r){
    return '<div class="list-item"><div class="row-between"><h4>'+esc(r.topic)+'</h4><span class="fineprint">'+r.id+" · "+fmtDate(r.at)+"</span></div>"
      +'<p class="small muted">'+esc(r.industry||"")+"</p>"
      +'<div class="btn-row"><button class="btn btn-sm" data-action="view-research" data-id="'+r.id+'">View report</button>'
      +'<button class="btn btn-sm" data-action="export-research" data-id="'+r.id+'">Export markdown</button>'
      +'<button class="btn btn-sm btn-danger" data-action="delete-research" data-id="'+r.id+'">Delete</button></div></div>';
  }).join("")+"</div>":emptyState("Knowledge base is empty","Research reports you generate will be saved here.");
  return form+'<div class="section-head"><h3>Knowledge base ('+state.research.length+")</h3></div>"+list;
}
function researchReport(r){
  var comps=r.competitors||[];
  var table=comps.length?("\n| Competitor | Positioning (fill from your notes) | Watch-outs |\n|---|---|---|\n"
    +comps.map(function(c){return "| "+c+" | To verify from sources | Pricing / offers to track |";}).join("\n")):"\nNo competitors listed.";
  return "# Research Report — "+r.topic+"\nDate: "+fmtDate(r.at)+"\nIndustry: "+(r.industry||"—")
    +"\nGenerated locally from founder-provided inputs (no web browsing performed).\n\n## Findings (from your notes)\n"+r.notes
    +"\n\n## Competitor comparison"+table
    +"\n\n## Recommendations\n- Validate the findings above against the listed sources before acting.\n- Pick one clear differentiator (price, speed, service, niche) and lead marketing with it.\n- Re-check competitor offers monthly; log changes in a new brief.\n\n## Sources\n"
    +((r.sources&&r.sources.length)?r.sources.map(function(s){return "- "+s;}).join("\n"):"- None provided — add sources for credibility.");
}

function viewDevelopment(){
  if(!state.projects.length) return emptyState("No development projects yet","Convert an order into a website project and its pipeline board + live preview will appear here.");
  var sel=state.projects.filter(function(p){return p.id===ui.selectedProject;})[0]||state.projects[0];
  var html=sel.steps[4].artifact;
  return '<div class="toolbar"><select id="devProject">'+state.projects.map(function(p){
      return '<option value="'+p.id+'"'+(p.id===sel.id?" selected":"")+">"+esc(p.name)+" ("+p.id+")</option>";}).join("")+"</select>"
    +'<button class="btn btn-primary" data-action="run-pipeline" data-id="'+sel.id+'">Run pipeline</button>'
    +(html?'<button class="btn" data-action="download-site" data-id="'+sel.id+'">Download HTML</button>':"")+"</div>"
    +'<div class="grid grid-2"><div class="panel"><h3>Pipeline board — '+esc(sel.name)+"</h3>"+pipelineHTML(sel,true)+"</div>"
    +'<div class="panel"><h3>Generated site preview</h3>'
    +(html?'<iframe class="preview" title="Generated website preview" sandbox="" srcdoc="'+esc(html)+'"></iframe><p class="fineprint">Preview of the real generated artifact. Download the HTML and publish it yourself — ApexOS does not deploy.</p>'
          :emptyState("Website not generated yet","Execute step 5 of the pipeline to generate the real HTML artifact."))
    +"</div></div>";
}

function viewQA(){
  var opts=state.projects.filter(function(p){return p.steps[4].artifact;});
  var form='<div class="panel"><h3>Website QA checker</h3><p class="small muted">Real checks on real HTML: doctype, lang, title, viewport, meta description, single H1, image alt coverage, empty links.</p>'
    +'<div class="form-grid"><div class="field"><label>Pick a generated project</label><select id="qaProject"><option value="">— paste HTML instead —</option>'
    +opts.map(function(p){return '<option value="'+p.id+'">'+esc(p.name)+"</option>";}).join("")+"</select></div></div>"
    +'<div class="field" style="margin-top:12px"><label>Or paste HTML</label><textarea id="qaHtml" style="min-height:160px;font-family:var(--mono);font-size:.8rem" placeholder="<!DOCTYPE html>…"></textarea></div>'
    +'<div class="btn-row"><button class="btn btn-primary" data-action="run-qa">Run QA checks</button></div>'
    +'<div id="qaResult" style="margin-top:14px"></div></div>';
  var history=state.qaReports.length?'<div class="table-wrap"><table><thead><tr><th>Report</th><th>Source</th><th>Score</th><th>When</th><th></th></tr></thead><tbody>'
    +state.qaReports.map(function(r){return "<tr><td>"+r.id+"</td><td>"+esc(r.source)+"</td><td>"+r.score+"% ("+r.passed+"/"+r.total+")</td><td>"+fmtDate(r.at)
      +'</td><td><button class="btn btn-sm" data-action="view-qa" data-id="'+r.id+'">Details</button></td></tr>';}).join("")
    +"</tbody></table></div>":emptyState("No QA reports yet","Run the checker above — every report is saved here.");
  return form+'<div class="section-head"><h3>Saved QA reports</h3></div>'+history;
}
function qaReportHTML(qa){
  return '<p><strong>Score: '+qa.score+"%</strong> — "+qa.passed+"/"+qa.total+" checks passed</p>"
    +'<div class="table-wrap"><table><thead><tr><th>Check</th><th>Result</th><th>Detail</th></tr></thead><tbody>'
    +qa.checks.map(function(c){return "<tr><td>"+esc(c.label)+'</td><td class="'+(c.pass?"check-pass":"check-fail")+'">'+(c.pass?"✓ Pass":"✗ Fail")+"</td><td>"+esc(c.detail)+"</td></tr>";}).join("")
    +"</tbody></table></div>";
}


function viewMarketing(){
  var form='<div class="panel"><h3>Campaign generator</h3><p class="small muted">Generates SEO title/meta, a social caption and a content outline locally from your inputs. You post manually — nothing is published by ApexOS.</p>'
    +'<form id="mktForm"><div class="form-grid">'
    +'<div class="field"><label>Business name *</label><input id="mktBusiness" required></div>'
    +'<div class="field"><label>Industry</label><input id="mktIndustry" placeholder="e.g. electronics repair"></div>'
    +'<div class="field"><label>City</label><input id="mktCity"></div>'
    +'<div class="field"><label>Keywords (comma separated)</label><input id="mktKeywords" placeholder="tv repair, ac service"></div>'
    +'</div><div class="btn-row"><button class="btn btn-primary" type="submit">Generate campaign</button></div></form>'
    +'<div id="mktResult" style="margin-top:14px"></div></div>';
  var list=state.campaigns.length?'<div class="stack">'+state.campaigns.map(function(c){
    return '<div class="list-item"><div class="row-between"><h4>'+esc(c.business)+'</h4><span class="fineprint">'+c.id+" · "+fmtDate(c.at)+"</span></div>"
      +'<p class="small"><strong>SEO title:</strong> '+esc(c.seoTitle)+"<br><strong>Meta:</strong> "+esc(c.metaDesc)+"</p>"
      +'<div class="btn-row"><button class="btn btn-sm" data-action="view-campaign" data-id="'+c.id+'">View full campaign</button>'
      +'<button class="btn btn-sm btn-danger" data-action="delete-campaign" data-id="'+c.id+'">Delete</button></div></div>';
  }).join("")+"</div>":emptyState("No campaigns yet","Generate your first campaign above; saved campaigns appear here.");
  return form+'<div class="section-head"><h3>Saved campaigns</h3></div>'+list;
}
function makeCampaign(business,industry,city,keywords){
  var kw=keywords.length?keywords:[industry||"quality service"];
  var where=city?" in "+city:"";
  var seoTitle=business+" | "+kw.slice(0,2).join(", ")+where;
  if(seoTitle.length>70) seoTitle=seoTitle.slice(0,67)+"…";
  var metaDesc=business+" offers "+kw.join(", ")+where+". Honest pricing, fast service and trusted local support. Contact us today for a free quote.";
  if(metaDesc.length>160) metaDesc=metaDesc.slice(0,157)+"…";
  var tags=kw.map(function(k){return "#"+k.replace(/[^a-z0-9]+/gi,"");}).join(" ");
  var caption="🚀 "+business+" is here"+where+"! We specialise in "+kw.join(", ")+" — quality work, honest prices, zero hassle. DM or call us today to get started. "+tags+(city?" #"+city.replace(/[^a-z0-9]+/gi,""):"");
  var outline="# Content outline — "+business+"\n1. Hero: "+kw[0]+where+" — one clear promise + call CTA\n2. Services: "+kw.join(" · ")+"\n3. Why us: experience, pricing transparency, warranty/support\n4. Reviews & proof (add real customer words only)\n5. FAQ: pricing, timing, service area\n6. Contact: phone, WhatsApp, location, hours";
  return {seoTitle:seoTitle,metaDesc:metaDesc,caption:caption,outline:outline};
}

function monthlyChart(){
  var months={};
  state.ledger.forEach(function(l){
    var m=String(l.date||"").slice(0,7); if(!m) return;
    months[m]=months[m]||{revenue:0,expense:0};
    months[m][l.type==="revenue"?"revenue":"expense"]+=Number(l.amount||0);
  });
  var keys=Object.keys(months).sort().slice(-6);
  if(!keys.length) return emptyState("No ledger data yet","Add revenue/expense entries and the monthly chart will draw itself from real data.");
  var max=1; keys.forEach(function(k){max=Math.max(max,months[k].revenue,months[k].expense);});
  return keys.map(function(k){
    return '<div class="bar-row"><span>'+k+' revenue</span><div class="bar-track"><div class="bar-fill" style="width:'+Math.round(months[k].revenue/max*100)+'%"></div></div><span class="muted">'+money(months[k].revenue)+"</span></div>"
      +'<div class="bar-row"><span>'+k+' expense</span><div class="bar-track"><div class="bar-fill amber" style="width:'+Math.round(months[k].expense/max*100)+'%"></div></div><span class="muted">'+money(months[k].expense)+"</span></div>";
  }).join("");
}
function itemsFormHTML(prefix){
  return '<div id="'+prefix+'Items">'
    +[0,1,2].map(function(i){
      return '<div class="form-grid" style="margin-bottom:8px"><div class="field span2"><label>Item '+(i+1)+' description</label><input class="'+prefix+'-desc" placeholder="Website design"></div>'
        +'<div class="field"><label>Qty</label><input class="'+prefix+'-qty" type="number" min="0" step="any" value="1"></div>'
        +'<div class="field"><label>Rate (₹)</label><input class="'+prefix+'-rate" type="number" min="0" step="any" value="0"></div></div>';
    }).join("")+"</div>";
}
function readItems(prefix){
  var descs=document.querySelectorAll("."+prefix+"-desc"),qtys=document.querySelectorAll("."+prefix+"-qty"),rates=document.querySelectorAll("."+prefix+"-rate");
  var items=[];
  descs.forEach(function(d,i){if(d.value.trim())items.push({desc:d.value.trim(),qty:Number(qtys[i].value)||0,rate:Number(rates[i].value)||0});});
  return items;
}
function invoiceText(inv){
  var t=inv.totals;
  return (inv.kind==="quotation"?"QUOTATION":"INVOICE")+" "+inv.id+"\nFrom: "+state.settings.companyName+" (Founder: "+state.settings.founderName+")\nTo: "+inv.customer
    +"\nDate: "+fmtDate(inv.at)+"\n"+(inv.kind==="invoice"?"Status: generated locally — NOT sent. Founder approval required before sending.\n":"")
    +"\nItems:\n"+t.lines.map(function(l){return "- "+l.desc+" × "+l.qty+" @ "+money(l.rate)+" = "+money(l.amount);}).join("\n")
    +"\n\nSubtotal: "+money(t.subtotal)+"\nGST ("+t.gstPct+"%): "+money(t.gst)+"\nTOTAL: "+money(t.total);
}
function viewFinance(){
  var k=kpis();
  var ledgerForm='<div class="panel"><h3>Add ledger entry</h3><form id="ledgerForm"><div class="form-grid">'
    +'<div class="field"><label>Type</label><select id="ledType"><option value="revenue">Revenue</option><option value="expense">Expense</option></select></div>'
    +'<div class="field"><label>Date</label><input id="ledDate" type="date" value="'+todayStr()+'" required></div>'
    +'<div class="field"><label>Category</label><input id="ledCategory" placeholder="Client payment / Hosting / Ads" required></div>'
    +'<div class="field"><label>Amount (₹)</label><input id="ledAmount" type="number" min="0" step="any" required></div>'
    +'<div class="field span2"><label>Note</label><input id="ledNote"></div>'
    +'</div><div class="btn-row"><button class="btn btn-primary" type="submit">Add entry</button></div></form></div>';
  var ledgerTable=state.ledger.length?'<div class="table-wrap"><table><thead><tr><th>Date</th><th>Type</th><th>Category</th><th>Amount</th><th>Note</th><th></th></tr></thead><tbody>'
    +state.ledger.map(function(l){return "<tr><td>"+esc(l.date)+"</td><td>"+badgeFor(l.type==="revenue"?"Paid":"Unpaid").replace(l.type==="revenue"?"Paid":"Unpaid",l.type)+"</td><td>"+esc(l.category)+"</td><td>"+money(l.amount)+"</td><td>"+esc(l.note||"")
      +'</td><td><button class="btn btn-sm btn-danger" data-action="delete-ledger" data-id="'+l.id+'">Delete</button></td></tr>';}).join("")
    +"</tbody></table></div>":emptyState("Ledger is empty","Record real revenue and expenses — totals and charts compute from these entries only.");
  var invoiceForm='<div class="panel"><h3>Invoice / quotation generator</h3><p class="small muted">Math is computed locally. Invoices are generated, never auto-sent — sending needs founder approval.</p>'
    +'<form id="invoiceForm"><div class="form-grid"><div class="field"><label>Document</label><select id="invKind"><option value="invoice">Invoice</option><option value="quotation">Quotation</option></select></div>'
    +'<div class="field"><label>Customer *</label><input id="invCustomer" required></div>'
    +'<div class="field"><label>GST % (optional)</label><input id="invGst" type="number" min="0" step="any" value="18"></div></div>'
    +'<div style="margin-top:12px">'+itemsFormHTML("inv")+"</div>"
    +'<div class="btn-row"><button class="btn btn-primary" type="submit">Generate document</button></div></form>'
    +'<div id="invResult" style="margin-top:14px"></div></div>';
  var docs=state.invoices.length?'<div class="stack">'+state.invoices.map(function(inv){
    return '<div class="list-item"><div class="row-between"><h4>'+esc(inv.kind==="quotation"?"Quotation":"Invoice")+" "+inv.id+" — "+esc(inv.customer)+'</h4><strong>'+money(inv.totals.total)+"</strong></div>"
      +'<p class="small muted">Subtotal '+money(inv.totals.subtotal)+" + GST "+inv.totals.gstPct+"% ("+money(inv.totals.gst)+") · "+fmtDate(inv.at)+" · Not sent</p>"
      +'<div class="btn-row"><button class="btn btn-sm" data-action="view-invoice" data-id="'+inv.id+'">View / print</button>'
      +'<button class="btn btn-sm" data-action="download-invoice" data-id="'+inv.id+'">Download</button>'
      +'<button class="btn btn-sm btn-amber" data-action="request-send-invoice" data-id="'+inv.id+'">Request approval to send</button></div></div>';
  }).join("")+"</div>":emptyState("No documents yet","Generated invoices and quotations will be saved here.");
  return '<div class="grid grid-kpi">'
    +'<div class="panel kpi"><div class="kpi-label">Revenue</div><div class="kpi-value">'+money(k.revenue)+'</div><div class="kpi-sub">Ledger total</div></div>'
    +'<div class="panel kpi"><div class="kpi-label">Expenses</div><div class="kpi-value">'+money(k.expenses)+'</div><div class="kpi-sub">Ledger total</div></div>'
    +'<div class="panel kpi"><div class="kpi-label">Net</div><div class="kpi-value">'+money(k.revenue-k.expenses)+'</div><div class="kpi-sub">Revenue − expenses</div></div></div>'
    +'<div class="panel" style="margin-top:16px"><h3>Monthly revenue vs expenses</h3>'+monthlyChart()+"</div>"
    +'<div class="grid grid-2" style="margin-top:16px">'+ledgerForm+invoiceForm+"</div>"
    +'<div class="section-head"><h3>Ledger</h3></div><div class="panel">'+ledgerTable+"</div>"
    +'<div class="section-head"><h3>Invoices &amp; quotations</h3></div>'+docs;
}

function allCustomers(){
  var map={};
  state.customers.forEach(function(c){map[c.name.toLowerCase()]={id:c.id,name:c.name,contact:c.contact,note:c.note,manual:true,orders:[]};});
  state.orders.forEach(function(o){
    var key=o.customer.toLowerCase();
    if(!map[key]) map[key]={id:"—",name:o.customer,contact:o.contactNote||"",note:"From orders",manual:false,orders:[]};
    map[key].orders.push(o);
    if(o.contactNote&&!map[key].contact) map[key].contact=o.contactNote;
  });
  return Object.keys(map).map(function(k){return map[k];});
}
function viewCustomers(){
  var customers=allCustomers();
  var form='<div class="panel"><h3>Add customer</h3><form id="customerForm"><div class="form-grid">'
    +'<div class="field"><label>Name *</label><input id="custName" required></div>'
    +'<div class="field"><label>Contact</label><input id="custContact" placeholder="Phone / WhatsApp"></div>'
    +'<div class="field span2"><label>Note</label><input id="custNote"></div>'
    +'</div><div class="btn-row"><button class="btn btn-primary" type="submit">Add customer</button></div></form></div>';
  var list=customers.length?'<div class="grid grid-2">'+customers.map(function(c){
    var total=c.orders.reduce(function(a,o){return a+Number(o.budget||0);},0);
    return '<div class="panel"><h3>'+esc(c.name)+'</h3><p class="small muted">'+esc(c.contact||"No contact note")+" · "+esc(c.note||"")+"</p>"
      +'<p class="small">'+c.orders.length+" order(s) · Total budget "+money(total)+"</p>"
      +(c.orders.length?"<ul class='small'>"+c.orders.map(function(o){return "<li>"+o.id+" — "+esc(o.businessName||o.customer)+" "+badgeFor(o.status)+" "+badgeFor(o.paymentStatus)+"</li>";}).join("")+"</ul>":'<p class="small muted">No orders yet.</p>')
      +"</div>";
  }).join("")+"</div>":emptyState("No customers yet","Customers appear automatically from orders, or add one manually above.");
  return form+'<div class="section-head"><h3>Customers ('+customers.length+")</h3></div>"+list;
}

function executiveReportText(){
  var r=ceoReport(),k=r.k;
  var lines=["# "+state.settings.companyName+" — Executive Report","Generated: "+fmtDate(nowISO())+" (local engine, real stored data only)","",
    "## Company","- Employees: "+k.total+" total, "+k.active+" active, "+k.working+" working",
    "- Tasks: "+k.pendingTasks+" pending, "+k.doneTasks+" completed, "+k.delayed+" delayed",
    "- Projects: "+k.activeProjects+" active · Orders: "+state.orders.length+" ("+k.newOrders+" new)",
    "- Approvals awaiting founder: "+k.awaiting,
    "- Revenue: "+money(k.revenue)+" · Expenses: "+money(k.expenses)+" · Net: "+money(k.revenue-k.expenses),"",
    "## Department performance"];
  deptStats().forEach(function(d){lines.push("- "+d.dept+": "+d.done+" done / "+d.pending+" pending ("+d.headcount+" people)");});
  lines.push("","## Delayed tasks");
  if(r.delayed.length) r.delayed.forEach(function(t){lines.push("- "+t.id+" "+t.title+" (deadline "+t.deadline+", "+t.assigneeName+")");});
  else lines.push("- None");
  lines.push("","## Recommendations (rule-based)");
  r.recs.forEach(function(x){lines.push("- "+x);});
  lines.push("","## Honesty note","Local planner — connect LLM backend in Settings for true AI agents. Nothing was emailed, published or charged by ApexOS.");
  return lines.join("\n");
}
function viewReports(){
  var deptRows=deptStats().map(function(d){
    return "<tr><td>"+esc(d.dept)+"</td><td>"+d.headcount+"</td><td>"+d.done+"</td><td>"+d.pending+"</td><td>"+d.pct+"%</td></tr>";
  }).join("");
  var auditHTML=state.audit.length?'<div class="table-wrap"><table><thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Detail</th></tr></thead><tbody>'
    +state.audit.slice(0,100).map(function(a){return "<tr><td>"+fmtDate(a.at)+"</td><td>"+esc(a.actor)+"</td><td>"+esc(a.action)+"</td><td>"+esc(a.detail)+"</td></tr>";}).join("")
    +"</tbody></table></div>":emptyState("Audit log is empty","Every founder and agent action will be recorded here. A fresh company starts with zero activity.");
  return '<div class="panel"><div class="row-between"><h3>Daily executive report</h3>'
    +'<button class="btn btn-primary btn-sm" data-action="export-report">Export report (.md)</button></div>'
    +'<pre class="artifact">'+esc(executiveReportText())+"</pre></div>"
    +'<div class="section-head"><h3>Department performance</h3></div>'
    +'<div class="panel"><div class="table-wrap"><table><thead><tr><th>Department</th><th>People</th><th>Tasks done</th><th>Pending</th><th>Completion</th></tr></thead><tbody>'+deptRows+"</tbody></table></div></div>"
    +'<div class="section-head"><h3>Audit log ('+state.audit.length+")</h3></div>"
    +'<div class="panel">'+auditHTML+"</div>";
}

function viewSettings(){
  var s=state.settings;
  return '<div class="grid grid-2">'
  +'<div class="panel"><h3>Company</h3><form id="settingsForm"><div class="form-grid">'
  +'<div class="field"><label>Company name</label><input id="setCompany" value="'+esc(s.companyName)+'"></div>'
  +'<div class="field"><label>Founder name</label><input id="setFounder" value="'+esc(s.founderName)+'"></div>'
  +'</div><div class="btn-row"><button class="btn btn-primary" type="submit">Save company settings</button></div></form>'
  +'<h4>Backend connection (Phase 2)</h4><p class="small muted">'
  +(supabaseConfigured()
    ?"Supabase configured in config.js · "+(session?"logged in as "+esc(session.user&&session.user.email||"founder")+" · cloud sync on":"not logged in — log in from the lock screen for cloud sync")
    :"Supabase not configured yet — fill config.js (SUPABASE_URL + publishable key) after creating the project. Local engine runs everything until then.")
  +"<br>LLM agents: "+(llmConnected()?"connected via backend":"not connected (needs login + backend URL)")+'</p>'
  +(session?'<div class="btn-row"><button class="btn btn-ghost" data-action="logout">Log out (local data stays)</button></div>':"")
  +'<form id="backendForm"><div class="field"><label>Backend URL (override — blank uses config.js)</label><input id="setBackendUrl" placeholder="https://your-backend.example.com" value="'+esc(backendUrl())+'"></div>'
  +'<div class="field" style="margin-top:10px"><label>Publishable key</label><input id="setBackendKey" placeholder="Publishable / anon key only — never a secret key" value="'+esc(s.backendKey)+'"></div>'
  +'<div class="btn-row"><button class="btn" type="submit">Save backend settings</button>'
  +'<button class="btn btn-primary" type="button" data-action="test-connection">Test connection</button></div>'
  +'<p class="small" id="connResult" role="status"></p></form></div>'
  +'<div class="panel"><h3>Data &amp; security</h3>'
  +'<p class="small muted">All company data lives in this browser under localStorage key <code>apexos-v1</code>. Export regularly for backup.</p>'
  +'<div class="btn-row"><button class="btn" data-action="export-json">Export company JSON</button>'
  +'<label class="btn" for="importFile">Import company JSON</label><input id="importFile" type="file" accept="application/json" hidden></div>'
  +'<h4>Change founder PIN</h4><p class="small muted">Local-only protection. Real authentication arrives with the Supabase backend phase.</p>'
  +'<form id="pinChangeForm"><div class="form-grid"><div class="field"><label>Current PIN</label><input id="pinCurrent" type="password" inputmode="numeric" maxlength="8" required></div>'
  +'<div class="field"><label>New PIN (4–8 digits)</label><input id="pinNew" type="password" inputmode="numeric" maxlength="8" required></div></div>'
  +'<div class="btn-row"><button class="btn" type="submit">Change PIN</button>'
  +'<button class="btn btn-ghost" type="button" data-action="lock">Lock workspace</button></div></form>'
  +'<h4>Danger zone</h4><p class="small muted">Reset wipes all local company data and re-seeds the organisation with zero activity.</p>'
  +'<div class="btn-row"><button class="btn btn-danger" data-action="reset-data">Reset all data</button></div></div></div>'
  +'<div class="section-head"><h3>Audit log</h3></div><div class="panel">'
  +(state.audit.length?'<div class="stack">'+state.audit.slice(0,20).map(function(a){return '<div class="list-item"><strong>'+esc(a.action)+'</strong> <span class="muted small">by '+esc(a.actor)+" · "+fmtDate(a.at)+'</span><br><span class="small muted">'+esc(a.detail)+"</span></div>";}).join("")+"</div>"
    :emptyState("Audit log is empty","Actions will be recorded here as the company operates."))
  +"</div>";
}

var VIEWS={overview:viewOverview,ceo:viewCEO,messages:viewMessages,employees:viewEmployees,departments:viewDepartments,
  projects:viewProjects,orders:viewOrders,research:viewResearch,development:viewDevelopment,qa:viewQA,
  marketing:viewMarketing,finance:viewFinance,customers:viewCustomers,reports:viewReports,settings:viewSettings};


/* ================= Render & modal ================= */
function renderNav(){
  var pending=state.approvals.filter(function(a){return a.status==="Pending";}).length;
  document.getElementById("mainNav").innerHTML=TABS.map(function(t){
    var badge=(t[0]==="ceo"&&pending)?'<span class="nav-badge">'+pending+"</span>":"";
    return '<button type="button" data-tab="'+t[0]+'" class="'+(currentTab===t[0]?"active":"")+'" aria-current="'+(currentTab===t[0])+'"><span class="nav-ico" aria-hidden="true">'+t[2]+"</span>"+esc(t[1])+badge+"</button>";
  }).join("");
  var tab=TABS.filter(function(t){return t[0]===currentTab;})[0];
  document.getElementById("pageTitle").textContent=tab?tab[1]:"ApexOS";
  document.getElementById("pageSub").textContent=tab?tab[3]:"";
  document.getElementById("companyNameSide").textContent=state.settings.companyName||"ApexOS";
  document.getElementById("founderPill").textContent="Founder: "+state.settings.founderName;
  var pill=document.getElementById("approvalPill");
  pill.hidden=!pending; pill.textContent=pending?pending+" approval(s) waiting":"";
  var llm=llmConnected();
  var note=document.getElementById("engineNote");
  if(note)note.innerHTML=llm
    ?'<span class="dot dot-green"></span> AI agents connected<br><small>LLM via Cloudflare Worker</small>'
    :'<span class="dot dot-amber"></span> Local engine active<br><small>'+(supabaseConfigured()?"Log in + backend URL for LLM agents":"LLM not connected")+"</small>";
  var bar=document.getElementById("honestyBar");
  if(bar)bar.textContent=llm
    ?"AI CEO · LLM connected — real model output via your backend. Nothing is emailed, paid, or published without founder approval."
    :"Local planner — connect LLM backend in Settings for true AI agents. Nothing here sends email, takes payment, or publishes without founder approval.";
  setSyncPill(session?"saved":"local");
}
function render(){
  if(!state) return;
  renderNav();
  var root=document.getElementById("viewRoot");
  var scrollY=window.scrollY;
  root.innerHTML=(VIEWS[currentTab]||viewOverview)();
  bindForms();
  window.scrollTo(0,scrollY);
}
function openModal(title,bodyHTML){
  document.getElementById("modalRoot").innerHTML='<div class="modal-back" data-action="close-modal-back"><div class="modal" role="dialog" aria-modal="true">'
    +'<div class="row-between"><h3>'+esc(title)+'</h3><button class="icon-btn" data-action="close-modal" aria-label="Close">✕</button></div>'
    +bodyHTML+"</div></div>";
}
function openDrawer(title,bodyHTML){
  document.getElementById("modalRoot").innerHTML='<div class="drawer-back" data-action="close-modal-back"></div>'
    +'<div class="drawer" role="dialog" aria-modal="true"><div class="row-between"><h3 style="margin:0">'+esc(title)
    +'</h3><button class="icon-btn" data-action="close-modal" aria-label="Close">✕</button></div>'+bodyHTML+"</div>";
}
function closeModal(){document.getElementById("modalRoot").innerHTML="";}

/* ================= Actions ================= */
async function handleAction(action,el,ev){
  var id=el.getAttribute("data-id");
  if(action==="close-modal"){closeModal();return;}
  if(action==="close-modal-back"){if(ev&&el===ev.target)closeModal();return;}
  if(action==="approve"||action==="reject"){
    var a=state.approvals.filter(function(x){return x.id===id;})[0]; if(!a)return;
    if(action==="reject"){
      openModal("Reject: "+a.title,'<form id="rejectForm"><div class="field"><label>Reason / rework note</label><textarea id="rejectNote" placeholder="What needs to change?"></textarea></div>'
        +'<div class="btn-row"><button class="btn btn-danger" type="submit">Confirm rejection</button></div></form>');
      document.getElementById("rejectForm").addEventListener("submit",function(ev){ev.preventDefault();
        decideApproval(a,false,document.getElementById("rejectNote").value.trim());closeModal();});
    } else decideApproval(a,true,"");
    return;
  }
  if(action==="run-task"){var t=state.tasks.filter(function(x){return x.id===id;})[0]; if(t)await executeTask(t); return;}
  if(action==="run-task-local"){var tl=state.tasks.filter(function(x){return x.id===id;})[0]; if(tl){tl.status="Pending";await executeTask(tl,true);} return;}
  if(action==="ceo-local-fallback"){
    var obj=ui.ceoFallbackObjective; ui.ceoFallbackObjective=""; ui.ceoFallbackError="";
    if(obj)createLocalPlan(obj);
    return;
  }
  if(action==="logout"){
    audit("Founder","Logged out","Cloud session ended; local data kept");
    await signOut(); save(); render(); toast("Logged out. Local company data stays on this device.");
    return;
  }
  if(action==="view-task"){var t2=state.tasks.filter(function(x){return x.id===id;})[0];
    if(t2)openModal(t2.id+" output",'<pre class="artifact">'+esc(t2.artifact||"No artifact yet.")+"</pre>"); return;}
  if(action==="execute-plan"){
    var ts=state.tasks.filter(function(x){return x.planId===id&&x.status!=="Completed";});
    if(!ts.length){toast("Plan already complete.");return;}
    for(var i=0;i<ts.length;i++) await executeTask(ts[i]);
    toast("Plan executed — every task produced a stored artifact."); return;
  }
  if(action==="emp-pause"||action==="emp-activate"){
    var e=empById(id); if(!e)return;
    e.status=action==="emp-pause"?"Paused":"Idle";
    audit("Founder","Employee "+(action==="emp-pause"?"paused":"activated"),e.id+" "+e.name);
    save();render();toast(e.name+" is now "+e.status+".");return;
  }
  if(action==="emp-profile"){
    var emp=empById(id); if(!emp)return;
    openDrawer(emp.name,
      '<p class="small muted">'+esc(emp.title)+" · "+esc(emp.department)+"</p>"+badgeFor(emp.status)
      +'<dl class="kv" style="margin-top:14px"><dt>ID</dt><dd>'+emp.id+"</dd><dt>Reports to</dt><dd>"+esc(emp.manager)
      +"</dd><dt>Model</dt><dd>"+esc(emp.model)+"</dd><dt>Tools</dt><dd>"+esc(emp.tools.join(", "))
      +"</dd><dt>Permissions</dt><dd>"+esc(emp.permissions.join(", "))
      +"</dd><dt>Current task</dt><dd>"+esc(emp.currentTask||"None")
      +"</dd><dt>Performance</dt><dd>"+emp.performanceScore+"% (from "+emp.history.length+" completed item(s))</dd></dl>"
      +"<h4>Responsibilities</h4><p class='small'>"+esc(emp.responsibilities)+"</p>"
      +'<form id="empEditForm"><div class="field"><label>Edit responsibilities</label><textarea id="empResp">'+esc(emp.responsibilities)+'</textarea></div>'
      +'<div class="field" style="margin-top:10px"><label>Reporting manager</label><input id="empManager" value="'+esc(emp.manager)+'"></div>'
      +'<div class="btn-row"><button class="btn btn-primary btn-sm" type="submit">Save changes</button></div></form>'
      +"<h4>History</h4>"+(emp.history.length?'<div class="stack">'+emp.history.slice(0,15).map(function(h){
          return '<div class="list-item"><strong>'+esc(h.title)+'</strong><br><span class="small muted">'+h.taskId+" · "+h.result+" · "+fmtDate(h.at)+"</span></div>";}).join("")+"</div>"
        :emptyState("No history yet","Completed tasks and pipeline steps will build this employee's record.")));
    document.getElementById("empEditForm").addEventListener("submit",function(ev){ev.preventDefault();
      emp.responsibilities=document.getElementById("empResp").value.trim();
      emp.manager=document.getElementById("empManager").value.trim()||emp.manager;
      audit("Founder","Employee updated",emp.id+" "+emp.name);save();render();toast("Employee updated.");});
    return;
  }
  if(action==="emp-assign"){
    var emp2=empById(id); if(!emp2)return;
    if(emp2.status==="Paused"){toast(emp2.name+" is paused and cannot receive tasks.","warn");return;}
    openModal("Assign task to "+emp2.name,'<form id="assignForm"><div class="field"><label>Task title *</label><input id="assignTitle" required></div>'
      +'<div class="field" style="margin-top:10px"><label>Description</label><textarea id="assignDesc"></textarea></div>'
      +'<div class="field" style="margin-top:10px"><label>Deadline</label><input id="assignDeadline" type="date"></div>'
      +'<div class="btn-row"><button class="btn btn-primary" type="submit">Create &amp; execute task</button></div></form>');
    document.getElementById("assignForm").addEventListener("submit",async function(ev){ev.preventDefault();
      var task=createTask({title:document.getElementById("assignTitle").value.trim(),
        description:document.getElementById("assignDesc").value.trim(),department:emp2.department,
        assigneeId:emp2.id,assigneeName:emp2.name,deadline:document.getElementById("assignDeadline").value});
      audit("Founder","Task assigned",task.id+" to "+emp2.name);save();closeModal();
      await executeTask(task);toast("Task completed with a stored output artifact.");});
    return;
  }
  if(action==="emp-add"){
    openModal("Add custom employee",'<form id="empAddForm"><div class="form-grid">'
      +'<div class="field"><label>Name *</label><input id="newEmpName" required></div>'
      +'<div class="field"><label>Title *</label><input id="newEmpTitle" required></div>'
      +'<div class="field"><label>Department</label><select id="newEmpDept">'+DEPARTMENTS.map(function(d){return "<option>"+esc(d)+"</option>";}).join("")+"</select></div>"
      +'<div class="field"><label>Reporting manager</label><input id="newEmpManager" placeholder="AI CEO"></div>'
      +'<div class="field span2"><label>Responsibilities</label><textarea id="newEmpResp"></textarea></div></div>'
      +'<div class="btn-row"><button class="btn btn-primary" type="submit">Add employee</button></div></form>');
    document.getElementById("empAddForm").addEventListener("submit",function(ev){ev.preventDefault();
      var name=document.getElementById("newEmpName").value.trim();
      var emp={id:uid("EMP","emp"),name:name,title:document.getElementById("newEmpTitle").value.trim(),
        department:document.getElementById("newEmpDept").value,manager:document.getElementById("newEmpManager").value.trim()||"AI CEO",
        responsibilities:document.getElementById("newEmpResp").value.trim(),model:MODEL_LABEL,tools:["local-engine"],
        permissions:["read-company-data","create-artifacts"],status:"Idle",currentTask:"",history:[],performanceScore:0,avatar:initials(name)};
      state.employees.push(emp);audit("Founder","Employee added",emp.id+" "+emp.name);
      save();closeModal();render();toast(emp.name+" joined as "+emp.id+".");});
    return;
  }
  if(action==="convert-order"){
    var o=state.orders.filter(function(x){return x.id===id;})[0]; if(!o)return;
    var p=createProjectFromOrder(o); ui.selectedProject=p.id; save();
    currentTab="projects"; render(); toast("Project "+p.id+" created — run the pipeline when ready."); return;
  }
  if(action==="goto-project"||action==="select-project"){ui.selectedProject=id;currentTab="projects";render();return;}
  if(action==="run-step"){
    var pr=state.projects.filter(function(x){return x.id===id;})[0];
    if(pr)await runStep(pr,Number(el.getAttribute("data-step"))); return;
  }
  if(action==="run-pipeline"){
    var pr2=state.projects.filter(function(x){return x.id===id;})[0];
    if(pr2)await runPipeline(pr2); return;
  }
  if(action==="view-artifact"){
    var pr3=state.projects.filter(function(x){return x.id===id;})[0];
    var st=pr3?pr3.steps[Number(el.getAttribute("data-step"))-1]:null;
    if(st)openModal(pr3.name+" — "+st.title,'<pre class="artifact">'+esc(st.artifact||"No artifact yet.")+"</pre>"); return;
  }
  if(action==="download-site"){
    var pr4=state.projects.filter(function(x){return x.id===id;})[0];
    if(pr4&&pr4.steps[4].artifact){download("index.html",pr4.steps[4].artifact,"text/html;charset=utf-8");
      audit("Founder","Website HTML downloaded",pr4.id);save();toast("index.html downloaded. Publish it yourself to go live.");}
    return;
  }
  if(action==="download-delivery"){
    var pr5=state.projects.filter(function(x){return x.id===id;})[0];
    if(pr5){download(pr5.id+"-delivery-package.txt",pr5.steps[10].artifact||"");
      if(pr5.steps[4].artifact)download("index.html",pr5.steps[4].artifact,"text/html;charset=utf-8");
      audit("Founder","Delivery package downloaded",pr5.id);save();toast("Delivery package downloaded — pending your publish.");}
    return;
  }
  if(action==="mark-delivered"){
    var pr6=state.projects.filter(function(x){return x.id===id;})[0];
    var ord=pr6?state.orders.filter(function(x){return x.id===pr6.orderId;})[0]:null;
    if(pr6&&ord&&pr6.founderApproved){ord.status="Delivered";pr6.status="Delivered";
      audit("Founder","Order marked Delivered",ord.id+" (founder-approved; publishing is manual)");
      sendMessage("AI CEO","Founder "+state.settings.founderName,"Order delivered: "+ord.id,
        "Order "+ord.id+" is marked Delivered after your approval. Reminder: the site goes live only when you publish the downloaded HTML, and the client still needs your manual update.",
        "Delivery package complete","Order status = Delivered");
      save();render();toast("Order "+ord.id+" marked Delivered.");}
    return;
  }
  if(action==="delete-order"){
    openModal("Delete order "+id+"?",'<p class="small muted">This removes the order record locally. Linked projects stay in Projects.</p>'
      +'<div class="btn-row"><button class="btn btn-danger" id="confirmDeleteOrder">Delete order</button></div>');
    document.getElementById("confirmDeleteOrder").addEventListener("click",function(){
      state.orders=state.orders.filter(function(x){return x.id!==id;});
      audit("Founder","Order deleted",id);save();closeModal();render();toast("Order deleted.");});
    return;
  }
  if(action==="edit-order"){
    var o2=state.orders.filter(function(x){return x.id===id;})[0]; if(!o2)return;
    openModal("Edit order "+o2.id,'<form id="orderEditForm"><div class="form-grid">'
      +'<div class="field"><label>Customer</label><input id="eoCustomer" value="'+esc(o2.customer)+'"></div>'
      +'<div class="field"><label>Contact note</label><input id="eoContact" value="'+esc(o2.contactNote||"")+'"></div>'
      +'<div class="field"><label>Budget (₹)</label><input id="eoBudget" type="number" min="0" step="any" value="'+o2.budget+'"></div>'
      +'<div class="field"><label>Deadline</label><input id="eoDeadline" type="date" value="'+esc(o2.deadline||"")+'"></div>'
      +'<div class="field"><label>Payment status</label><select id="eoPayment">'+["Unpaid","Partial","Paid"].map(function(s){return "<option"+(o2.paymentStatus===s?" selected":"")+">"+s+"</option>";}).join("")+"</select></div>"
      +'<div class="field"><label>Status</label><select id="eoStatus">'+ORDER_STAGES.map(function(s){return "<option"+(o2.status===s?" selected":"")+">"+s+"</option>";}).join("")+"</select></div>"
      +'<div class="field span2"><label>Requirements</label><textarea id="eoReq">'+esc(o2.requirements)+"</textarea></div></div>"
      +'<p class="fineprint">Note: setting status to Delivered here still requires founder approval in the pipeline for website projects.</p>'
      +'<div class="btn-row"><button class="btn btn-primary" type="submit">Save order</button></div></form>');
    document.getElementById("orderEditForm").addEventListener("submit",function(ev){ev.preventDefault();
      var newStatus=document.getElementById("eoStatus").value;
      var proj=projectForOrder(o2.id);
      if(newStatus==="Delivered"&&proj&&!proj.founderApproved){toast("Founder approval gate (pipeline step 10) must pass before Delivered.","warn");return;}
      o2.customer=document.getElementById("eoCustomer").value.trim()||o2.customer;
      o2.contactNote=document.getElementById("eoContact").value.trim();
      o2.budget=Number(document.getElementById("eoBudget").value)||0;
      o2.deadline=document.getElementById("eoDeadline").value;
      o2.paymentStatus=document.getElementById("eoPayment").value;
      o2.status=newStatus; o2.requirements=document.getElementById("eoReq").value.trim();
      audit("Founder","Order updated",o2.id);save();closeModal();render();toast("Order saved.");});
    return;
  }
  if(action==="quote-order"){
    var o3=state.orders.filter(function(x){return x.id===id;})[0]; if(!o3)return;
    openModal("Quotation for "+o3.id,'<form id="quoteForm">'+itemsFormHTML("quo")
      +'<div class="field"><label>GST %</label><input id="quoGst" type="number" min="0" step="any" value="18"></div>'
      +'<div class="btn-row"><button class="btn btn-primary" type="submit">Save quotation to order</button></div></form>');
    document.getElementById("quoteForm").addEventListener("submit",function(ev){ev.preventDefault();
      var items=readItems("quo");
      if(!items.length){toast("Add at least one item with a description.","warn");return;}
      o3.quotation=calcTotals(items,document.getElementById("quoGst").value);
      audit("Founder","Quotation saved",o3.id+" total "+money(o3.quotation.total));
      save();closeModal();render();toast("Quotation saved: "+money(o3.quotation.total));});
    return;
  }
  if(action==="view-research"||action==="export-research"||action==="delete-research"){
    var r=state.research.filter(function(x){return x.id===id;})[0]; if(!r)return;
    if(action==="view-research")openModal(r.topic,'<pre class="artifact">'+esc(researchReport(r))+"</pre>");
    if(action==="export-research"){download(r.id+"-research.md",researchReport(r),"text/markdown;charset=utf-8");toast("Research report exported.");}
    if(action==="delete-research"){state.research=state.research.filter(function(x){return x.id!==id;});
      audit("Founder","Research deleted",id);save();render();}
    return;
  }
  if(action==="run-qa"){
    var sel=document.getElementById("qaProject").value;
    var html=document.getElementById("qaHtml").value;
    var source="Pasted HTML";
    if(sel){var prj=state.projects.filter(function(x){return x.id===sel;})[0];
      if(prj){html=prj.steps[4].artifact;source=prj.name;}}
    if(!html.trim()){toast("Paste HTML or pick a generated project first.","warn");return;}
    var qa=qaCheck(html);
    var report={id:uid("QA","qa"),source:source,score:qa.score,passed:qa.passed,total:qa.total,checks:qa.checks,at:nowISO()};
    state.qaReports.unshift(report);
    var qaMgr=empByTitle("QA Manager");
    if(qaMgr){qaMgr.history.unshift({taskId:report.id,title:"QA check: "+source,result:"Completed",at:report.at});recomputePerformance(qaMgr);}
    audit("QA Manager","QA report generated",report.id+" "+source+" — "+qa.score+"%");
    save();
    render();
    var slot=document.getElementById("qaResult");
    if(slot)slot.innerHTML=qaReportHTML(qa);
    toast("QA complete: "+qa.score+"% ("+qa.passed+"/"+qa.total+")");
    return;
  }
  if(action==="view-qa"){
    var qr=state.qaReports.filter(function(x){return x.id===id;})[0];
    if(qr)openModal("QA report "+qr.id+" — "+qr.source,qaReportHTML(qr)); return;
  }
  if(action==="view-campaign"||action==="delete-campaign"){
    var c=state.campaigns.filter(function(x){return x.id===id;})[0]; if(!c)return;
    if(action==="delete-campaign"){state.campaigns=state.campaigns.filter(function(x){return x.id!==id;});
      audit("Founder","Campaign deleted",id);save();render();return;}
    openModal("Campaign — "+c.business,'<dl class="kv"><dt>SEO title</dt><dd>'+esc(c.seoTitle)+"</dd><dt>Meta description</dt><dd>"+esc(c.metaDesc)
      +"</dd><dt>Social caption</dt><dd>"+esc(c.caption)+'</dd></dl><h4>Content outline</h4><pre class="artifact">'+esc(c.outline)+"</pre>"
      +'<p class="fineprint">Draft only — post manually after review.</p>'); return;
  }
  if(action==="delete-ledger"){
    state.ledger=state.ledger.filter(function(x){return x.id!==id;});
    audit("Founder","Ledger entry deleted",id);save();render();return;
  }
  if(action==="view-invoice"||action==="download-invoice"||action==="request-send-invoice"){
    var inv=state.invoices.filter(function(x){return x.id===id;})[0]; if(!inv)return;
    if(action==="view-invoice")openModal(inv.id,'<pre class="artifact">'+esc(invoiceText(inv))+'</pre><div class="btn-row"><button class="btn" onclick="window.print()">Print</button></div>');
    if(action==="download-invoice"){download(inv.id+".txt",invoiceText(inv));toast("Downloaded. Nothing was sent.");}
    if(action==="request-send-invoice"){
      requestApproval("invoice-send","Send "+inv.kind+" "+inv.id+" to "+inv.customer,
        "Total "+money(inv.totals.total)+". ApexOS cannot email this itself — approval records your decision so you can send it manually with confidence.",inv.id);
      save();render();toast("Approval requested. The document has NOT been sent.","warn");}
    return;
  }
  if(action==="export-report"){download("apexos-executive-report.md",executiveReportText(),"text/markdown;charset=utf-8");
    audit("Founder","Executive report exported","");save();toast("Report exported.");return;}
  if(action==="export-json"){
    download("apexos-company-export.json",JSON.stringify(state,null,2),"application/json");
    audit("Founder","Company JSON exported","");save();toast("Company JSON exported.");return;
  }
  if(action==="test-connection"){
    var url=((document.getElementById("setBackendUrl").value||"").trim()||backendUrl()).replace(/\/+$/,"");
    var out=document.getElementById("connResult");
    if(!url){out.textContent="Enter a backend URL first.";return;}
    out.textContent="Testing "+url+"/health …";
    try{
      var resp=await fetch(url+"/health",{method:"GET"});
      var text=""; try{text=(await resp.text()).slice(0,200);}catch(e){}
      out.textContent=resp.ok?("✅ Connected — HTTP "+resp.status+" "+text):("⚠️ Reached server but HTTP "+resp.status+" "+text);
      audit("Founder","Backend connection tested",url+"/health → HTTP "+resp.status);
    }catch(err){
      out.textContent="❌ Could not reach "+url+"/health ("+err.message+"). The local engine keeps working; check the URL and CORS on your backend.";
      audit("Founder","Backend connection failed",url+"/health — "+err.message);
    }
    save(); return;
  }
  if(action==="reset-data"){
    openModal("Reset all ApexOS data?",'<p class="small muted">This permanently deletes orders, projects, tasks, finance, messages and settings stored in this browser, then re-seeds a fresh company. Export JSON first if you need a backup.</p>'
      +'<div class="btn-row"><button class="btn btn-danger" id="confirmReset">Yes, reset everything</button></div>');
    document.getElementById("confirmReset").addEventListener("click",function(){
      var pin=state.pinHash; state=seedState(); state.pinHash=pin;
      audit("Founder","Company data reset","Fresh organisation seeded");
      save();closeModal();currentTab="overview";render();toast("Company reset to a fresh seed.");});
    return;
  }
  if(action==="lock"){lockWorkspace();return;}
}


/* ================= Forms ================= */
function val(id){var el=document.getElementById(id);return el?el.value.trim():"";}
function createLocalPlan(objective){
    var plan=planObjective(objective,state.employees);
    var planId=uid("PLN","plan");
    var ceo=empByTitle("AI CEO");
    sendMessage("Founder "+state.settings.founderName,ceo?ceo.name+" (AI CEO)":"AI CEO","Objective: "+objective.slice(0,80),objective,"Founder objective","Plan "+planId+" with "+plan.tasks.length+" department task(s)");
    var mgrSeen={};
    plan.tasks.forEach(function(pt){
      var task=createTask({title:pt.title,description:pt.description+"\n\nObjective: "+objective,department:pt.department,
        assigneeId:pt.assigneeId,assigneeName:pt.assigneeName,planId:planId});
      if(pt.managerName&&!mgrSeen[pt.department]){mgrSeen[pt.department]=1;
        sendMessage(ceo?ceo.name+" (AI CEO)":"AI CEO",pt.managerName,"Plan "+planId+": "+pt.department+" workstream",
          "Founder objective: "+objective+"\nYour department owns: "+pt.title+"\nAssigned to: "+pt.assigneeName,
          "Founder objective","Department task "+task.id+" created");
        if(pt.assigneeName&&pt.assigneeName!==pt.managerName)
          sendMessage(pt.managerName,pt.assigneeName,"Task assigned: "+task.id,pt.title+"\n"+pt.description,"Plan "+planId,"Task "+task.id+" pending execution");
      }
    });
    if(plan.needsApproval)
      requestApproval("sensitive-plan","Sensitive steps in plan "+planId,
        "The objective mentions delivery/publishing/invoicing/sending. Those steps need your approval before anyone proceeds. Objective: "+objective,planId);
    audit("AI CEO","Plan created",planId+" — "+plan.tasks.length+" tasks across "+plan.departments.join(", "));
    save();render();toast("Plan "+planId+" created with "+plan.tasks.length+" task(s). Execute it when ready.");
}
function bindForms(){
  var f;
  f=document.getElementById("ceoForm");
  if(f)f.addEventListener("submit",async function(ev){ev.preventDefault();
    var objective=val("ceoObjective"); if(!objective)return;
    if(llmConnected()){
      var btn=ev.target.querySelector('button[type="submit"]');
      if(btn){btn.disabled=true;btn.textContent="AI CEO is planning…";}
      try{
        var ceoEmp=empByTitle("AI CEO");
        var res=await backendExecute("ceo",
          "You are the AI CEO. Founder objective: "+objective
          +"\n\nWrite a short executive plan, then end with a JSON block exactly like "
          +'{\"tasks\":[{\"title\":\"...\",\"department\":\"Website Development\",\"description\":\"...\"}]} '
          +"listing 3-8 concrete department tasks. Department must be one of: Website Development, Research & Innovation, Order & Sales, Quality Assurance, Marketing, Customer Support, Finance, Human Resources. "
          +"Never claim anything was sent, published or paid; sensitive steps need founder approval.",
          companySummary(),
          ceoEmp?{id:ceoEmp.id,name:ceoEmp.name,title:ceoEmp.title,responsibilities:ceoEmp.responsibilities}:null);
        var planId=uid("PLN","plan");
        state.ceoPlans.unshift({id:planId,objective:objective,plan:res.output,model:res.model||"",at:nowISO()});
        var parsed=parsePlanTasks(res.output);
        sendMessage("Founder "+state.settings.founderName,ceoEmp?ceoEmp.name+" (AI CEO)":"AI CEO",
          "Objective: "+objective.slice(0,80),objective,"Founder objective","LLM plan "+planId+" created");
        sendMessage(ceoEmp?ceoEmp.name+" (AI CEO)":"AI CEO","Founder "+state.settings.founderName,
          "Plan "+planId+" ready ("+(res.model||"LLM")+")",res.output,"Founder objective",
          parsed.length?parsed.length+" department task(s) created":"Plan artifact stored; no structured tasks parsed");
        parsed.forEach(function(pt){
          var assignee=assignForDept(pt.department);
          createTask({title:pt.title,description:pt.description+"\n\nObjective: "+objective,
            department:pt.department,assigneeId:assignee?assignee.id:null,
            assigneeName:assignee?assignee.name:"Unassigned",planId:planId});
        });
        if(/deliver|publish|invoice|send|payment|deploy/i.test(objective))
          requestApproval("sensitive-plan","Sensitive steps in LLM plan "+planId,
            "The objective mentions delivery/publishing/invoicing/sending. Those steps need your approval. Objective: "+objective,planId);
        audit("AI CEO","LLM plan created",planId+" — "+parsed.length+" tasks ("+(res.model||"LLM")+")");
        ui.ceoFallbackObjective=""; ui.ceoFallbackError=""; state.ceoLastError="";
        save();render(); window.scrollTo(0,0);
        toast("AI CEO plan "+planId+" ready"+(parsed.length?" with "+parsed.length+" task(s).":"."));
      }catch(err){
        ui.ceoFallbackObjective=objective; ui.ceoFallbackError=err.message; state.ceoLastError=err.message;
        audit("AI CEO","LLM plan failed",err.message);
        save();render(); window.scrollTo(0,0);
        toast("AI CEO failed: "+err.message,"err");
      }
      return;
    }
    createLocalPlan(objective);
  });
  f=document.getElementById("msgForm");
  if(f)f.addEventListener("submit",function(ev){ev.preventDefault();
    var to=val("msgTo"),subject=val("msgSubject"),body=val("msgBody");
    sendMessage("Founder "+state.settings.founderName,to,subject,body,"Founder message","Task created");
    var dept=to==="AI CEO"?"Executive Office":to;
    var pool=state.employees.filter(function(e){return e.department===dept&&e.status!=="Paused";});
    var assignee=to==="AI CEO"?empByTitle("AI CEO"):(pool.filter(function(e){return /Manager$/.test(e.title);})[0]||pool[0]);
    var task=createTask({title:subject,description:body,department:dept,
      assigneeId:assignee?assignee.id:null,assigneeName:assignee?assignee.name:"Unassigned"});
    sendMessage(assignee?assignee.name:to,"Founder "+state.settings.founderName,"Re: "+subject,
      "Received. Task "+task.id+" has been created"+(assignee?" and assigned to "+assignee.name:"")+".\n\n(Local planner acknowledgement — connect LLM backend in Settings for true AI agents. Execute the task from the AI CEO tab to generate its output.)",
      subject,"Task "+task.id+" created");
    audit("Founder","Message sent",to+" — "+subject+" ("+task.id+")");
    save();render();toast("Message sent; task "+task.id+" created.");
  });
  ["empSearch","empDept","empStatus"].forEach(function(id){
    var el=document.getElementById(id); if(!el)return;
    el.addEventListener(id==="empSearch"?"input":"change",function(){
      ui.empSearch=val("empSearch");ui.empDept=val("empDept");ui.empStatus=val("empStatus");
      var pos=el.selectionStart; render();
      var again=document.getElementById(id); if(again){again.focus();try{again.setSelectionRange(pos,pos);}catch(e){}}
    });
  });
  f=document.getElementById("orderForm");
  if(f)f.addEventListener("submit",function(ev){ev.preventDefault();
    var order={id:uid("ORD","order"),customer:val("ordCustomer"),contactNote:val("ordContact"),
      businessName:val("ordBusiness"),industry:val("ordIndustry"),services:val("ordServices"),color:val("ordColor"),
      budget:Number(val("ordBudget"))||0,deadline:val("ordDeadline"),paymentStatus:val("ordPayment"),
      status:val("ordStatus"),requirements:val("ordReq"),referenceNotes:val("ordRef"),
      assigned:[],quotation:null,projectId:null,rejectionNote:"",createdAt:nowISO()};
    var salesMgr=empByTitle("Sales Manager"),orderMgr=empByTitle("Order Manager");
    order.assigned=[salesMgr?salesMgr.name:"",orderMgr?orderMgr.name:""].filter(Boolean);
    state.orders.unshift(order);
    sendMessage(orderMgr?orderMgr.name:"Order Manager","AI CEO","New order "+order.id+" — "+order.customer,
      "Budget "+money(order.budget)+", deadline "+(order.deadline||"not set")+", payment "+order.paymentStatus+". Awaiting conversion to a website project.",
      "Order intake form","Order "+order.id+" recorded as "+order.status);
    audit("Founder","Order created",order.id+" — "+order.customer);
    save();render();toast("Order "+order.id+" created.");
  });
  f=document.getElementById("researchForm");
  if(f)f.addEventListener("submit",function(ev){ev.preventDefault();
    var r={id:uid("RES","research"),topic:val("resTopic"),industry:val("resIndustry"),
      competitors:val("resCompetitors").split(",").map(function(s){return s.trim();}).filter(Boolean),
      sources:val("resSources").split("\n").map(function(s){return s.trim();}).filter(Boolean),
      notes:val("resNotes"),at:nowISO()};
    state.research.unshift(r);
    var mgr=empByTitle("Research Manager");
    if(mgr){mgr.history.unshift({taskId:r.id,title:"Research report: "+r.topic,result:"Completed",at:r.at});recomputePerformance(mgr);}
    audit("Research Manager","Research report generated",r.id+" — "+r.topic);
    save();render();toast("Research report saved to the knowledge base.");
  });
  var devSel=document.getElementById("devProject");
  if(devSel)devSel.addEventListener("change",function(){ui.selectedProject=devSel.value;render();});
  f=document.getElementById("mktForm");
  if(f)f.addEventListener("submit",function(ev){ev.preventDefault();
    var business=val("mktBusiness"),industry=val("mktIndustry"),city=val("mktCity");
    var keywords=val("mktKeywords").split(",").map(function(s){return s.trim();}).filter(Boolean);
    var gen=makeCampaign(business,industry,city,keywords);
    var c={id:uid("CMP","campaign"),business:business,industry:industry,city:city,keywords:keywords,
      seoTitle:gen.seoTitle,metaDesc:gen.metaDesc,caption:gen.caption,outline:gen.outline,at:nowISO()};
    state.campaigns.unshift(c);
    audit("Marketing Manager","Campaign generated",c.id+" — "+business);
    save();render();toast("Campaign generated and saved (draft — post manually).");
  });
  f=document.getElementById("ledgerForm");
  if(f)f.addEventListener("submit",function(ev){ev.preventDefault();
    var entry={id:uid("LED","ledger"),type:val("ledType"),date:val("ledDate"),category:val("ledCategory"),
      amount:Number(val("ledAmount"))||0,note:val("ledNote"),at:nowISO()};
    if(entry.amount<=0){toast("Amount must be greater than zero.","warn");return;}
    state.ledger.unshift(entry);
    audit("Founder","Ledger entry added",entry.type+" "+money(entry.amount)+" — "+entry.category);
    save();render();toast("Ledger entry added.");
  });
  f=document.getElementById("invoiceForm");
  if(f)f.addEventListener("submit",function(ev){ev.preventDefault();
    var items=readItems("inv");
    if(!items.length){toast("Add at least one item with a description.","warn");return;}
    var inv={id:uid(val("invKind")==="quotation"?"QUO":"INV","invoice"),kind:val("invKind"),
      customer:val("invCustomer"),totals:calcTotals(items,val("invGst")),at:nowISO(),sent:false};
    state.invoices.unshift(inv);
    audit("Finance Manager",(inv.kind==="quotation"?"Quotation":"Invoice")+" generated",inv.id+" — "+money(inv.totals.total)+" (not sent)");
    save();render();toast(inv.id+" generated: "+money(inv.totals.total)+". Not sent — approval required to send.");
  });
  f=document.getElementById("customerForm");
  if(f)f.addEventListener("submit",function(ev){ev.preventDefault();
    var c={id:uid("CUS","customer"),name:val("custName"),contact:val("custContact"),note:val("custNote")};
    state.customers.unshift(c);audit("Founder","Customer added",c.name);
    save();render();toast("Customer added.");
  });
  f=document.getElementById("settingsForm");
  if(f)f.addEventListener("submit",function(ev){ev.preventDefault();
    state.settings.companyName=val("setCompany")||"ApexOS";
    state.settings.founderName=val("setFounder")||"Siddhesh";
    audit("Founder","Company settings saved",state.settings.companyName);
    save();render();toast("Company settings saved.");
  });
  f=document.getElementById("backendForm");
  if(f)f.addEventListener("submit",function(ev){ev.preventDefault();
    state.settings.backendUrl=val("setBackendUrl");
    state.settings.backendKey=val("setBackendKey");
    audit("Founder","Backend settings saved",state.settings.backendUrl||"(cleared)");
    save();render();toast("Backend settings saved.");
  });
  f=document.getElementById("pinChangeForm");
  if(f)f.addEventListener("submit",function(ev){ev.preventDefault();
    if(hashPin(val("pinCurrent"))!==state.pinHash){toast("Current PIN is incorrect.","err");return;}
    var next=val("pinNew");
    if(!/^\d{4,8}$/.test(next)){toast("New PIN must be 4–8 digits.","warn");return;}
    state.pinHash=hashPin(next);audit("Founder","PIN changed","Local PIN updated");
    save();render();toast("PIN changed.");
  });
  var imp=document.getElementById("importFile");
  if(imp)imp.addEventListener("change",function(){
    var file=imp.files&&imp.files[0]; if(!file)return;
    var reader=new FileReader();
    reader.onload=function(){
      try{
        var data=JSON.parse(String(reader.result));
        if(!data||data.version!==1||!Array.isArray(data.employees))throw new Error("Not an ApexOS v1 export");
        state=ensureCompat(data); audit("Founder","Company JSON imported",file.name);
        save();render();toast("Company data imported.");
      }catch(err){toast("Import failed: "+err.message,"err");}
    };
    reader.readAsText(file);
  });
}

/* ================= PIN gate ================= */
function hashPin(pin){
  var h=5381,s="apexos:"+pin;
  for(var i=0;i<s.length;i++)h=((h<<5)+h+s.charCodeAt(i))>>>0;
  return "h"+h.toString(36);
}
async function lockWorkspace(){
  try{sessionStorage.removeItem("apexos-unlocked");}catch(e){}
  if(session){audit("Founder","Locked workspace","Cloud session signed out; local data kept");persistLocal();await signOut();}
  document.getElementById("app").hidden=true;
  showPinGate();
}
var gateMode="pin"; /* "auth" | "pin" */
function setGateMode(mode){
  gateMode=mode;
  var auth=document.getElementById("authForm"),pin=document.getElementById("pinForm"),
      toggle=document.getElementById("gateToggle"),fine=document.getElementById("gateFineprint");
  if(mode==="auth"){
    auth.hidden=false; pin.hidden=true; toggle.hidden=false;
    toggle.textContent="Use local PIN instead (offline mode)";
    document.getElementById("pinSubtitle").textContent="Log in to sync your company across devices and enable AI agents.";
    fine.textContent="Secure login via Supabase. Your company data syncs to your cloud database; local copy stays as offline backup.";
    setTimeout(function(){document.getElementById("authEmail").focus();},50);
  }else{
    auth.hidden=true; pin.hidden=false;
    toggle.hidden=!supabaseConfigured();
    toggle.textContent="Use email login instead (cloud sync)";
    var isSet=!!state.pinHash;
    document.getElementById("pinSubtitle").textContent=isSet
      ?"Enter your founder PIN to unlock this local workspace."
      :"Set a founder PIN to protect this local workspace.";
    fine.textContent=supabaseConfigured()
      ?"Offline mode: local PIN only, no cloud sync until you log in."
      :"Local-only protection stored in this browser (Phase 1). This PIN is not a server login.";
    setTimeout(function(){document.getElementById("pinInput").focus();},50);
  }
}
function showPinGate(){
  var gate=document.getElementById("pinGate"); gate.style.display="grid";
  var isSet=!!state.pinHash;
  document.getElementById("pinSubmit").textContent=isSet?"Unlock":"Set PIN & Enter";
  document.getElementById("pinConfirm").style.display=isSet?"none":"";
  document.getElementById("pinConfirmLabel").style.display=isSet?"none":"";
  document.getElementById("pinError").textContent="";
  document.getElementById("pinInput").value="";
  var ae=document.getElementById("authError"); if(ae)ae.textContent="";
  setGateMode(supabaseConfigured()?"auth":"pin");
}
function unlock(){
  try{sessionStorage.setItem("apexos-unlocked","1");}catch(e){}
  document.getElementById("pinGate").style.display="none";
  document.getElementById("app").hidden=false;
  render();
}

/* ================= Init ================= */
function init(){
  state=loadState(); persistLocal();
  document.getElementById("gateToggle").addEventListener("click",function(){
    setGateMode(gateMode==="auth"?"pin":"auth");
  });
  async function authFlow(kind){
    var email=document.getElementById("authEmail").value.trim();
    var pass=document.getElementById("authPassword").value;
    var err=document.getElementById("authError");
    var btn=document.getElementById("authSubmit");
    err.textContent="";
    if(!email){err.textContent="Enter your email.";return;}
    if(kind!=="forgot"&&pass.length<6){err.textContent="Password must be at least 6 characters.";return;}
    btn.disabled=true; btn.textContent="Please wait…";
    try{
      if(kind==="forgot"){
        await authRequest("/auth/v1/recover",{email:email});
        err.textContent="Password reset email sent — check your inbox.";
      }else if(kind==="signup"){
        var data=await authRequest("/auth/v1/signup",{email:email,password:pass});
        if(data&&data.access_token){
          adoptSession(data);
          audit("Founder","Account created + logged in",email);
          document.getElementById("authPassword").value="";
          unlock(); await syncOnLogin();
          toast("Welcome, Founder — company synced ☁");
        }else{
          err.textContent="Account created. Confirm your email, then log in.";
        }
      }else{
        var d2=await authRequest("/auth/v1/token?grant_type=password",{email:email,password:pass});
        adoptSession(d2);
        audit("Founder","Logged in",email);
        document.getElementById("authPassword").value="";
        unlock(); await syncOnLogin();
        toast("Welcome back, Founder ☁");
      }
    }catch(e){err.textContent=e.message;}
    btn.disabled=false; btn.textContent="Log in";
  }
  document.getElementById("authForm").addEventListener("submit",function(ev){ev.preventDefault();authFlow("login");});
  document.getElementById("authSignup").addEventListener("click",function(){authFlow("signup");});
  document.getElementById("authForgot").addEventListener("click",function(){authFlow("forgot");});
  window.addEventListener("online",function(){if(session&&(syncState==="offline"||syncState==="error"))cloudPushState();});
  document.getElementById("pinForm").addEventListener("submit",function(ev){
    ev.preventDefault();
    var pin=document.getElementById("pinInput").value.trim();
    var err=document.getElementById("pinError");
    if(!/^\d{4,8}$/.test(pin)){err.textContent="PIN must be 4–8 digits.";return;}
    if(!state.pinHash){
      if(pin!==document.getElementById("pinConfirm").value.trim()){err.textContent="PINs do not match.";return;}
      state.pinHash=hashPin(pin);
      audit("Founder","Founder PIN set","Local-only protection enabled");
      save(); unlock(); toast("Welcome to ApexOS, Founder "+state.settings.founderName+".");
    }else if(hashPin(pin)===state.pinHash){unlock();}
    else{err.textContent="Incorrect PIN.";}
  });
  document.getElementById("lockBtn").addEventListener("click",lockWorkspace);
  var sidebar=document.getElementById("sidebar"),scrim=document.getElementById("scrim");
  function setSidebar(open){sidebar.classList.toggle("open",open);scrim.hidden=!open;}
  document.getElementById("menuBtn").addEventListener("click",function(){setSidebar(true);});
  document.getElementById("sidebarClose").addEventListener("click",function(){setSidebar(false);});
  scrim.addEventListener("click",function(){setSidebar(false);});
  document.getElementById("mainNav").addEventListener("click",function(ev){
    var btn=ev.target.closest("[data-tab]"); if(!btn)return;
    currentTab=btn.getAttribute("data-tab"); setSidebar(false); render();
    document.getElementById("viewRoot").focus({preventScroll:true}); window.scrollTo(0,0);
  });
  document.body.addEventListener("click",function(ev){
    var el=ev.target.closest("[data-action]"); if(!el)return;
    handleAction(el.getAttribute("data-action"),el,ev);
  });
  document.addEventListener("keydown",function(ev){if(ev.key==="Escape")closeModal();});
  var unlocked=false;
  try{unlocked=sessionStorage.getItem("apexos-unlocked")==="1";}catch(e){}
  if(supabaseConfigured()&&session){
    ensureFreshSession().then(function(ok){
      if(ok){unlock();syncOnLogin();}
      else if(state.pinHash&&unlocked)unlock();
      else showPinGate();
    });
  }
  else if(state.pinHash&&unlocked) unlock(); else showPinGate();
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();

})();
