import type { BookingMode, PersonInput, RpcCall } from '../src/lib/booking/types.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createBookingService } from '../src/lib/booking/service.ts';
const env={BOOKING_ENABLED:'true',BOOKING_TOKEN_SECRET:'test-secret-'.repeat(4),STELLO_EVENT_ID:'ski-2027',ROOM_ADMIN_TOKEN:'admin-'.repeat(8)};
function harness(overrides: NonNullable<Parameters<typeof createBookingService>[1]> = {}) {
  const calls: RpcCall[]=[];let time=1000000;let revoked=false;
  const handler=createBookingService(env,{
    now:()=>time,
    verifyTicket:async ref=>({ticketId:ref,eventId:env.STELLO_EVENT_ID,valid:!revoked}),
    rpc:async(...call)=>{calls.push(call);if(call[0]==='skiogmagi_rate_limit')return true;return {reference:'receipt',status:'confirmed'};},...overrides,
  });
  const request=async(action: string, body?: unknown, headers: Record<string, string> = {})=>{
    const response=await handler(new Request(`https://skiogmagi.no/api/booking/${action}`,{
      method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...headers},...(body===undefined?{}:{body:JSON.stringify(body)}),
    }),'127.0.0.1');return {status:response.status,data:await response.json(),headers:response.headers};
  };
  const person=async (id: string): Promise<PersonInput> =>({firstname:'Test',lastname:'Person',mail:'test@example.no',phone:'+4712345678',reference:id,proof:(await request('verify',{reference:id})).data.proof});
  const payload=async(n=3,mode: BookingMode = 'automatic')=>({requestKey:randomUUID(),mode,preference:'women',accepted:true,note:'',people:await Promise.all(Array.from({length:n},(_,i)=>person(`ticket-${i}`)))});
  return {calls,request,payload,expire:()=>time+=1800001,revoke:()=>revoked=true};
}
test('automatic 3/4 groups verify every ticket and submit canonical identities',async()=>{
  for(const n of [2,3,4]) {const h=harness();const result=await h.request('submit',await h.payload(n));assert.equal(result.status,200);const call=h.calls.find(c=>c[0]==='skiogmagi_create_booking');assert.ok(call);assert.equal(call[1].p_request.people.length,n);assert.equal(call[1].p_request.people[0].ticketId,'ticket-0');assert.ok(!JSON.stringify(call).includes('proof'));assert.match(result.headers.get('Cache-Control') ?? '',/no-store/);}
});
test('manual groups require every ticket',async()=>{
  const h=harness();const body=await h.payload(2,'manual');delete body.people[1].proof;delete body.people[1].reference;assert.equal((await h.request('submit',body)).status,400);
});
test('reject incorrect group sizes and missing consent',async()=>{
  const h=harness();for(const [n,mode] of [[1,'automatic'],[3,'manual']] as const)assert.equal((await h.request('submit',await h.payload(n,mode))).status,400);
  const p=await h.payload();p.accepted=false;assert.equal((await h.request('submit',p)).status,400);
});
test('reject duplicate ticket ids',async()=>{const h=harness();const p=await h.payload();p.people[1]={...p.people[0]};assert.equal((await h.request('submit',p)).data.error,'duplicate_ticket');});
test('reject proof tampering, expiry and substitution',async()=>{
  for(const kind of ['tampered','expired','changed']) {const h=harness();const p=await h.payload();if(kind==='tampered')p.people[0].proof+='x';if(kind==='expired')h.expire();if(kind==='changed')p.people[0].reference='another-ticket';assert.equal((await h.request('submit',p)).data.error,'verify_again');assert.ok(!h.calls.some(c=>c[0]==='skiogmagi_create_booking'));}
});
test('recheck revoked ticket at final submission',async()=>{const h=harness();const p=await h.payload();h.revoke();assert.equal((await h.request('submit',p)).data.error,'invalid_ticket');});
test('wrong-event tickets never receive proof',async()=>{const h=harness({verifyTicket:async()=>({valid:true,eventId:'wrong',ticketId:'x'})});assert.equal((await h.request('verify',{reference:'x'})).status,422);});
test('unfinished Stello adapter fails closed',async()=>{const handler=createBookingService(env,{rpc:async()=>true});const result=await handler(new Request('https://skiogmagi.no/api/booking/verify',{method:'POST',body:JSON.stringify({reference:'x'})}));assert.equal(result.status,503);assert.equal((await result.json()).error,'stello_not_configured');});
test('rate limit rejects before verification',async()=>{const h=harness({rpc:async()=>false});assert.equal((await h.request('verify',{reference:'x'})).status,429);});
test('staff API requires secret and validates assignment ids',async()=>{
  const h=harness();assert.equal((await h.request('admin')).status,401);assert.equal((await h.request('admin',undefined,{Authorization:`Bearer ${env.ROOM_ADMIN_TOKEN}`})).status,200);
  assert.equal((await h.request('admin',{action:'assign',ids:['1'],roomType:3,note:'checked'}, {Authorization:`Bearer ${env.ROOM_ADMIN_TOKEN}`})).status,400);
});
test('booking stays closed unless BOOKING_ENABLED is exactly true',async()=>{
  for(const value of [undefined,'','false','TRUE','1']) {
    const calls: string[]=[];
    const handler=createBookingService({...env,BOOKING_ENABLED:value},{
      verifyTicket:async()=>{calls.push('stello');return null;},
      rpc:async(...call)=>{calls.push(call[0]);return [];},
    });
    for(const action of ['verify','submit']) {
      const result=await handler(new Request(`https://skiogmagi.no/api/booking/${action}`,{method:'POST',body:JSON.stringify({reference:'x'})}));
      assert.equal(result.status,403);assert.equal((await result.json()).error,'booking_closed');
    }
    assert.deepEqual(calls,[]);
    assert.equal((await handler(new Request('https://skiogmagi.no/api/booking/availability'))).status,200);
    assert.equal((await handler(new Request('https://skiogmagi.no/api/booking/admin',{headers:{Authorization:`Bearer ${env.ROOM_ADMIN_TOKEN}`}}))).status,200);
  }
});
test('Supabase secret key is sent as apikey only',async()=>{
  const sent: Headers[]=[];
  const handler=createBookingService({...env,SUPABASE_URL:'https://example.supabase.co/',SUPABASE_SECRET_KEY:'sb_secret_test'},{
    fetch:async(_input,init)=>{sent.push(new Headers(init?.headers));return new Response('[]');},
  });
  assert.equal((await handler(new Request('https://skiogmagi.no/api/booking/availability'))).status,200);
  assert.equal(sent[0].get('apikey'),'sb_secret_test');assert.equal(sent[0].has('authorization'),false);
});
test('reject cross-origin mutation',async()=>{const h=harness();assert.equal((await h.request('verify',{reference:'x'},{Origin:'https://evil.example'})).status,403);});
test('reject malformed people and invalid phone numbers',async()=>{const h=harness();const p=await h.payload();p.people[1].phone='';assert.equal((await h.request('submit',p)).status,400);p.people[1].phone='-------';assert.equal((await h.request('submit',p)).status,400);assert.equal((await h.request('submit',{...p,people:[null,...p.people.slice(1)]})).status,400);});
test('retries retain the request key and content fingerprint',async()=>{const h=harness();const p=await h.payload();await h.request('submit',p);await h.request('submit',p);const calls=h.calls.filter(c=>c[0]==='skiogmagi_create_booking');assert.equal(calls[0][1].p_request.requestKey,calls[1][1].p_request.requestKey);assert.equal(calls[0][1].p_request.requestHash,calls[1][1].p_request.requestHash);});


test('Stello lookup uses canonical ticket ID and fails closed',async t=>{
  const {verifyStelloTicket}=await import('../src/lib/booking/stello.ts');
  const context={eventId:'event-code',env:{STELLO_API_KEY:'test-key'}};
  let status=200, body:unknown={data:{id:'canonical-ticket',object:'ticket',valid:true}};
  const calls:string[]=[];
  t.mock.method(globalThis,'fetch',async (input: string | URL | Request,init?: RequestInit)=>{
    calls.push(String(input));assert.equal(new Headers(init?.headers).get('authorization'),'Bearer test-key');
    return new Response(JSON.stringify(body),{status});
  });
  assert.deepEqual(await verifyStelloTicket('abc1234',context),{ticketId:'canonical-ticket',eventId:'event-code',valid:true});
  assert.match(calls[0],/events\/event-code\/tickets\/abc1234$/);
  body={data:{id:'canonical-ticket',object:'ticket',valid:false}};assert.equal((await verifyStelloTicket('abc1234',context))?.valid,false);
  status=404;assert.equal(await verifyStelloTicket('unknown',context),null);
  status=503;await assert.rejects(()=>verifyStelloTicket('abc1234',context),/stello_unavailable/);
  status=200;body={data:{id:'x'}};await assert.rejects(()=>verifyStelloTicket('abc1234',context),/stello_unavailable/);
});
