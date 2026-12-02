import type { BookingMode, PersonInput, RpcCall } from '../src/lib/booking/types.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createBookingService } from '../src/lib/booking/service.ts';
import { openingStatus, parseOpensAt } from '../src/lib/booking/opening.ts';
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
test('rate limit says how many seconds remain in the current minute',async()=>{
  for(const [time,seconds] of [[60000,60],[61000,59],[119001,1]]) {
    const h=harness({now:()=>time,rpc:async()=>false});const result=await h.request('verify',{reference:'x'});
    assert.equal(result.data.retryAfter,seconds);assert.equal(result.headers.get('Retry-After'),String(seconds));
  }
});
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
test('opening time requires an offset and a real date',()=>{
  const expected=Date.UTC(2026,11,10,17,0,0);
  for(const value of ['2026-12-10T18:00:00+01:00','2026-12-10T18:00+01:00','2026-12-10T17:00:00Z','2026-12-10T12:00:00-05:00'])assert.equal(parseOpensAt(value),expected,value);
  for(const value of ['2026-12-10T18:00:00','2026-12-10 18:00:00+01:00','2026-12-10','18:00','10.12.2026 18:00','2026-02-30T18:00:00+01:00','2026-12-10T24:00:00+01:00','2026-12-10T18:00:00+0100','2026-12-10T18:00:00+25:00'])assert.equal(parseOpensAt(value),null,value);
});
test('opening status reports Norwegian time and keeps unreadable times closed',()=>{
  const now=Date.UTC(2026,11,1);
  const winter=openingStatus({BOOKING_ENABLED:'true',BOOKING_OPENS_AT:' 2026-12-10T18:00:00+01:00 '},now);
  assert.equal(winter.enabled,false);assert.equal(winter.opensAt,'2026-12-10T17:00:00.000Z');assert.match(winter.opensAtNorway ?? '',/10\. desember 2026.*18:00:00/);
  // A summer offset in December is one hour early, and the Norwegian time shows it.
  assert.match(openingStatus({BOOKING_ENABLED:'true',BOOKING_OPENS_AT:'2026-12-10T18:00:00+02:00'},now).opensAtNorway ?? '',/17:00:00/);
  const invalid=openingStatus({BOOKING_ENABLED:'true',BOOKING_OPENS_AT:'2026-12-10T18:00:00'},now);
  assert.equal(invalid.enabled,false);assert.equal(invalid.configError,'invalid_opens_at');
  assert.equal(openingStatus({BOOKING_ENABLED:'true',BOOKING_OPENS_AT:''},now).enabled,true);
  const off=openingStatus({BOOKING_ENABLED:'false',BOOKING_OPENS_AT:'2020-01-01T00:00:00+01:00'},now);
  assert.equal(off.enabled,false);assert.equal(off.opensAt,null);
});
test('server clock opens verification exactly at the opening time',async()=>{
  const opens=Date.UTC(2026,11,10,17,0,0);let time=opens-1;
  const handler=createBookingService({...env,BOOKING_OPENS_AT:'2026-12-10T18:00:00+01:00'},{
    now:()=>time,rpc:async()=>true,verifyTicket:async ref=>({ticketId:ref,eventId:env.STELLO_EVENT_ID,valid:true}),
  });
  const verify=()=>handler(new Request('https://skiogmagi.no/api/booking/verify',{method:'POST',body:JSON.stringify({reference:'x'})}));
  assert.equal((await verify()).status,403);
  time=opens;assert.equal((await verify()).status,200);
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
  let status=200, body:unknown={data:{id:'canonical-ticket',object:'ticket',valid:true,ticket_type:{id:'n97d8jstmjgtcygme808jrb90d8j00w7'}}};
  const calls:string[]=[];
  t.mock.method(globalThis,'fetch',async (input: string | URL | Request,init?: RequestInit)=>{
    calls.push(String(input));assert.equal(new Headers(init?.headers).get('authorization'),'Bearer test-key');
    return new Response(JSON.stringify(body),{status});
  });
  assert.deepEqual(await verifyStelloTicket('abc1234',context),{ticketId:'canonical-ticket',eventId:'event-code',valid:true});
  assert.match(calls[0],/events\/event-code\/tickets\/abc1234$/);
  body={data:{id:'canonical-ticket',object:'ticket',valid:false}};assert.equal((await verifyStelloTicket('abc1234',context))?.valid,false);
  body={data:{id:'canonical-ticket',object:'ticket',valid:true,ticket_type:{id:'n9761r4c01twzky00cmgj6xzyh8j02xf'}}};assert.equal((await verifyStelloTicket('regular',context))?.valid,true);
  body={data:{id:'bus',object:'ticket',valid:true,ticket_type:{id:'n9741vgjef1cyk2w795hpk9nks8j05c8'}}};await assert.rejects(()=>verifyStelloTicket('bus',context),/bus_ticket/);
  body={data:{id:'other',object:'ticket',valid:true,ticket_type:{id:'unknown'}}};await assert.rejects(()=>verifyStelloTicket('other',context),/wrong_ticket_type/);
  body={data:{id:'missing',object:'ticket',valid:true}};await assert.rejects(()=>verifyStelloTicket('missing',context),/stello_unavailable/);
  status=404;assert.equal(await verifyStelloTicket('unknown',context),null);
  status=503;await assert.rejects(()=>verifyStelloTicket('abc1234',context),/stello_unavailable/);
  status=200;body={data:{id:'x'}};await assert.rejects(()=>verifyStelloTicket('abc1234',context),/stello_unavailable/);
});


test('Supabase RPC accepts modern secret keys and legacy service JWTs',async()=>{
  for(const [key,expectedAuth] of [['sb_secret_example',null],['legacy.jwt.token','Bearer legacy.jwt.token']] as const){
    let received:Headers | undefined;
    const handler=createBookingService({...env,SUPABASE_URL:'https://example.supabase.co',SUPABASE_SERVICE_ROLE_KEY:key},{fetch:async (_input,init)=>{received=new Headers(init?.headers);return Response.json([]);}});
    const response=await handler(new Request('https://skiogmagi.no/api/booking/availability'));
    assert.equal(response.status,200);assert.equal(received?.get('apikey'),key);assert.equal(received?.get('authorization'),expectedAuth);
  }
});

test('Stello rate limit passes its wait on to the client',async t=>{
  let header: Record<string,string>={'Retry-After':'7'};
  t.mock.method(globalThis,'fetch',async()=>new Response('{}',{status:429,headers:header}));
  const handler=createBookingService({...env,STELLO_API_KEY:'test-key'},{rpc:async()=>true});
  for(const expected of [7,10]) {
    const result=await handler(new Request('https://skiogmagi.no/api/booking/verify',{method:'POST',body:JSON.stringify({reference:'x'})}));
    assert.equal(result.status,429);assert.deepEqual(await result.json(),{error:'stello_busy',retryAfter:expected});
    header={};
  }
});
