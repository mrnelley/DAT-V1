import test from 'node:test';
import assert from 'node:assert/strict';
import {createUserHandler} from '../supabase/functions/compass-admin-users/handler.js';
const payload={action:'create',email:'new@example.invalid',positionTitle:'Director, Finance',roles:['director'],departments:['Finance'],requestId:'12345678-1234-4234-8234-123456789012'};
const setup=(options={})=>{
 const calls=[];let account=options.account||null;
 const user={auth:{getUser:async()=>options.invalid?{error:{}}:{data:{user:{id:'caller'}}}},rpc:async(name,args)=>{
  calls.push({name,args});if(name==='compass_access_context')return {data:{admin:!options.notAdmin}};
  if(name==='compass_admin_members')return {data:{departments:['Finance','New department']}};
  if(name==='compass_admin_user_lookup')return {data:account};
  if(name==='compass_admin_positions')return {data:{positions:[{id:'finance-position',title:'Finance position',department:'Finance',departments:options.departments || ['Finance'],active:true},{id:'archived-position',title:'Archived position',active:false}]}};
  if(name==='compass_set_metric_member'){if(options.assignmentFailure)return {error:{message:'Denied'}};account.assigned=true;return {data:null};}
  return {data:null};
 }};
 const admin={auth:{admin:{createUser:async data=>{calls.push({name:'createUser',data});account={id:'new-id',requestId:data.app_metadata.compass_provisioning_id,assigned:false,confirmed:false};return {data:{user:{id:'new-id'}}};},inviteUserByEmail:async(email,options)=>{calls.push({name:'invite',email,options});return {data:{}};}}}};
 const handler=createUserHandler({createClient:(_url,key)=>key==='server-only'?admin:user,env:key=>({SUPABASE_URL:'https://example.supabase.co',SUPABASE_ANON_KEY:'public',SUPABASE_SERVICE_ROLE_KEY:'server-only',COMPASS_APP_URL:options.appUrl})[key]});
 const send=(data=payload,headers={authorization:'Bearer verified','origin':'http://127.0.0.1:4174'})=>handler(new Request('https://example/functions/admin',{method:'POST',headers,body:JSON.stringify(data)}));
 return {send,calls,handler};
};
test('user creation never confirms email or sends an invitation implicitly',async()=>{const {send,calls}=setup();const response=await send();assert.equal(response.status,200);assert.equal(calls.find(c=>c.name==='createUser').data.email_confirm,false);assert.equal(calls.filter(c=>c.name==='invite').length,0);assert.deepEqual(calls.find(c=>c.name==='compass_set_metric_member').args.payload.roles,['director']);});
test('same request retry returns the created account without replacing access',async()=>{const {send,calls}=setup();await send();await send();assert.equal(calls.filter(c=>c.name==='createUser').length,1);assert.equal(calls.filter(c=>c.name==='compass_set_metric_member').length,1);});
test('different request cannot overwrite an existing account',async()=>{const {send,calls}=setup({account:{id:'existing',requestId:'different',assigned:true}});assert.equal((await send()).status,409);assert.equal(calls.filter(c=>c.name==='createUser'||c.name==='compass_set_metric_member').length,0);});
test('missing authentication, invalid sessions, non-Admins and unknown origins cannot create users',async()=>{for(const option of [{invalid:true},{notAdmin:true}]){const {send,calls}=setup(option);assert.ok([401,403].includes((await send()).status));assert.equal(calls.filter(c=>c.name==='createUser').length,0);}const {send}=setup();assert.equal((await send(payload,{})).status,401);assert.equal((await send(payload,{authorization:'Bearer token',origin:'https://other.invalid'})).status,403);});
test('invalid roles and departments are rejected before account creation',async()=>{for(const change of [{roles:['superuser']},{departments:['Operations']},{positionTitle:''}]){const {send,calls}=setup();assert.equal((await send({...payload,...change})).status,400);assert.equal(calls.filter(c=>c.name==='createUser').length,0);}});

test('connecting a person uses an existing position without requiring a title or department payload',async()=>{
 const {send,calls}=setup();
 const response=await send({action:'create',email:payload.email,requestId:payload.requestId,positionIds:['finance-position']});
 assert.equal(response.status,200);
 const assignment=calls.find(c=>c.name==='compass_set_metric_member').args.payload;
 assert.deepEqual(assignment.positions,['finance-position']);
 assert.equal(assignment.positionTitle,'Finance position');
 assert.equal(calls.filter(c=>c.name==='invite').length,0);
});

test('missing, unknown and archived position selections cannot create an account',async()=>{
 for(const positionIds of [[],['unknown'],['archived-position']]){
  const {send,calls}=setup();
  assert.equal((await send({action:'create',email:payload.email,requestId:payload.requestId,positionIds})).status,400);
  assert.equal(calls.filter(c=>c.name==='createUser').length,0);
 }
});
test('assignment failures leave a recoverable account and report failure',async()=>{const {send}=setup({assignmentFailure:true});const response=await send();assert.equal(response.status,422);assert.match((await response.json()).error,/access could not be saved/);});
test('invitations require an existing assigned unconfirmed account',async()=>{const {send,calls}=setup({account:{id:'new-id',assigned:true,confirmed:false}});assert.equal((await send({action:'invite',email:payload.email})).status,200);assert.equal(calls.filter(c=>c.name==='invite').length,1);const missing=setup();assert.equal((await missing.send({action:'invite',email:payload.email})).status,404);});

test('hosted invitations use the app callback and accept the configured hosted origin',async()=>{
 const {send,calls}=setup({appUrl:'https://compass.example.org/previous-path',account:{id:'new-id',assigned:true,confirmed:false}});
 const response=await send({action:'invite',email:payload.email},{authorization:'Bearer verified',origin:'https://compass.example.org'});
 assert.equal(response.status,200);
 assert.equal(response.headers.get('Access-Control-Allow-Origin'),'https://compass.example.org');
 assert.equal(calls.find(c=>c.name==='invite').options.redirectTo,'https://compass.example.org/auth/callback');
});

test('dev domain allows Admin requests and keeps invitations on the custom domain',async()=>{
 const {send,calls}=setup({appUrl:'https://hdc-compass.dev',account:{id:'new-id',assigned:true,confirmed:false}});
 const response=await send({action:'invite',email:payload.email},{authorization:'Bearer verified',origin:'https://hdc-compass.dev'});
 assert.equal(response.status,200);
 assert.equal(response.headers.get('Access-Control-Allow-Origin'),'https://hdc-compass.dev');
 assert.equal(calls.find(c=>c.name==='invite').options.redirectTo,'https://hdc-compass.dev/auth/callback');
 const rejected=await send(payload,{authorization:'Bearer verified',origin:'https://old-deployment.vercel.app'});
 assert.equal(rejected.status,403);
});

test('apex and www preflights allow browser provisioning; unrelated origins stay denied',async()=>{
 for(const appUrl of ['https://hdc-compass.dev','https://www.hdc-compass.dev']){
  const {handler,send,calls}=setup({appUrl});
  for(const origin of ['https://hdc-compass.dev','https://www.hdc-compass.dev']){
   const response=await handler(new Request('https://example/functions/admin',{method:'OPTIONS',headers:{origin,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'authorization,apikey,content-type,x-client-info,x-retry-count'}}));
   assert.equal(response.status,204);assert.equal(response.headers.get('Access-Control-Allow-Origin'),origin);
   for(const h of ['authorization','apikey','content-type','x-client-info','x-retry-count'])assert.ok(response.headers.get('Access-Control-Allow-Headers').split(',').map(s=>s.trim()).includes(h));
   assert.equal((await send(payload,{origin,authorization:'Bearer verified'})).status,200);
  }
  assert.equal(calls.filter(c=>c.name==='createUser').length,1);
  for(const origin of ['https://hdc-compass.dev.evil.invalid','https://preview.vercel.app']){
   const rejected=await handler(new Request('https://example/functions/admin',{method:'OPTIONS',headers:{origin}}));assert.equal(rejected.status,403);assert.equal(rejected.headers.get('Access-Control-Allow-Origin'),null);
  }
 }
});

 test('newly created departments and all position associations carry into account creation',async()=>{
 const {send,calls}=setup({departments:['Finance','New department']});
 assert.equal((await send({...payload,positionIds:['finance-position']})).status,200);
 assert.deepEqual(calls.find(c=>c.name==='compass_set_metric_member').args.payload.departments,['Finance','New department']);
 });
