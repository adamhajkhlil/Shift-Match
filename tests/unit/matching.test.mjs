import test from 'node:test';
import assert from 'node:assert/strict';

function normTime(t) {
  const [h, m] = t.trim().split(':');
  return `${h.padStart(2, '0')}:${m.padStart(2, '0')}`;
}
const daySet = (...values) => values.filter(Boolean);
function overlap(a, b) { const set = new Set(b); return a.some((d) => set.has(d)); }
function exact(a, b) { return a.length === b.length && [...a].sort().every((d, i) => d === [...b].sort()[i]); }
function pref(candidate, start) {
  for (const [n, from, to] of [[1,candidate.pref1StartTime,candidate.pref1EndTime],[2,candidate.pref2StartTime,candidate.pref2EndTime],[3,candidate.pref3StartTime,candidate.pref3EndTime]]) {
    if (from && to && normTime(from) === start) return n;
  }
  return null;
}
function evaluateReciprocalMatch(a, b) {
  if (a.userId === b.userId || a.weekStart !== b.weekStart) return null;
  if (a.accountStatus !== 'approved' || b.accountStatus !== 'approved') return null;
  if ((a.weeklyHours ?? 40) !== (b.weeklyHours ?? 40)) return null;
  if (!['published','matched'].includes(a.offerStatus) || !['published','matched'].includes(b.offerStatus)) return null;
  const ap = pref(a, normTime(b.startTime));
  const bp = pref(b, normTime(a.startTime));
  const aOff = daySet(a.prefDayOff1,a.prefDayOff2,a.prefDayOff3);
  const bOff = daySet(b.prefDayOff1,b.prefDayOff2,b.prefDayOff3);
  const aDays = overlap(aOff, daySet(b.dayOff1,b.dayOff2,b.dayOff3));
  const bDays = overlap(bOff, daySet(a.dayOff1,a.dayOff2,a.dayOff3));
  if (ap === null || bp === null) return null;
  if (!aDays && !bDays) return null;
  const aExact = exact(aOff, daySet(b.dayOff1,b.dayOff2,b.dayOff3));
  const bExact = exact(bOff, daySet(a.dayOff1,a.dayOff2,a.dayOff3));
  return { category: aExact && bExact && ap !== null && bp !== null ? 'great' : 'good', userAMatchedPref: ap, userBMatchedPref: bp, daysOffMatchA: aDays, daysOffMatchB: bDays };
}
const WEEK='2026-12-21', SAT='2026-12-26', SUN='2026-12-27', FRI='2026-12-25', THU='2026-12-24', WED='2026-12-23';
function candidate(overrides={}) {
  return {userId:'a',weeklyHours:40,accountStatus:'approved',weekStart:WEEK,offerStatus:'published',startTime:'13:00',endTime:'22:00',dayOff1:SAT,dayOff2:SUN,pref1StartTime:'09:00',pref1EndTime:'18:00',pref2StartTime:null,pref2EndTime:null,pref3StartTime:null,pref3EndTime:null,prefDayOff1:SAT,prefDayOff2:SUN,...overrides};
}

test('40h reciprocal shift + both exact days off => perfect match',()=>{
 const a=candidate({userId:'a'}), b=candidate({userId:'b',startTime:'09:00',endTime:'18:00',pref1StartTime:'13:00',pref1EndTime:'22:00'});
 const r=evaluateReciprocalMatch(a,b); assert.equal(r.category,'great'); assert.equal(r.userAMatchedPref,1); assert.equal(r.userBMatchedPref,1);
});
test('day-off overlap cannot create a good match when preferred shift starts do not match',()=>{
 const a=candidate({userId:'a',dayOff1:THU,dayOff2:FRI,prefDayOff1:SAT,prefDayOff2:SUN,pref1StartTime:'06:00',pref1EndTime:'15:00'});
 const b=candidate({userId:'b',startTime:'09:00',endTime:'18:00',dayOff1:THU,dayOff2:WED,prefDayOff1:FRI,prefDayOff2:SAT,pref1StartTime:'14:00',pref1EndTime:'23:00'});
 assert.equal(evaluateReciprocalMatch(a,b),null);
});
test('preferred shift start matches even when end time and lunch timing differ',()=>{
 const a=candidate({userId:'a',startTime:'13:00',endTime:'22:00',pref1StartTime:'09:00',pref1EndTime:'18:00'});
 const b=candidate({userId:'b',startTime:'09:00',endTime:'17:30',pref1StartTime:'13:00',pref1EndTime:'21:30'});
 const r=evaluateReciprocalMatch(a,b); assert.equal(r.category,'great'); assert.equal(r.userAMatchedPref,1); assert.equal(r.userBMatchedPref,1);
});
test('no shared preferred days off => no match even if shift times match',()=>{
 const a=candidate({userId:'a',prefDayOff1:SAT,prefDayOff2:SUN});
 const b=candidate({userId:'b',startTime:'09:00',endTime:'18:00',pref1StartTime:'13:00',pref1EndTime:'22:00',prefDayOff1:THU,prefDayOff2:FRI,dayOff1:THU,dayOff2:FRI});
 assert.equal(evaluateReciprocalMatch(a,b),null);
});
test('28h matches only 28h and uses three days off and 7-hour spans',()=>{
 const a=candidate({userId:'a',weeklyHours:28,endTime:'20:00',dayOff1:FRI,dayOff2:SAT,dayOff3:SUN,prefDayOff1:FRI,prefDayOff2:SAT,prefDayOff3:SUN,pref1StartTime:'09:00',pref1EndTime:'16:00'});
 const b=candidate({userId:'b',weeklyHours:28,startTime:'09:00',endTime:'16:00',dayOff1:FRI,dayOff2:SAT,dayOff3:SUN,prefDayOff1:FRI,prefDayOff2:SAT,prefDayOff3:SUN,pref1StartTime:'13:00',pref1EndTime:'20:00'});
 assert.equal(evaluateReciprocalMatch(a,b).category,'great');
 assert.equal(evaluateReciprocalMatch(a,{...b,weeklyHours:40}),null);
});
test('three-day exact set is order independent',()=>{
 const a=candidate({userId:'a',weeklyHours:28,endTime:'20:00',pref1StartTime:'09:00',pref1EndTime:'16:00',dayOff1:FRI,dayOff2:SAT,dayOff3:SUN,prefDayOff1:FRI,prefDayOff2:SAT,prefDayOff3:SUN});
 const b=candidate({userId:'b',weeklyHours:28,startTime:'09:00',endTime:'16:00',pref1StartTime:'13:00',pref1EndTime:'20:00',dayOff1:SUN,dayOff2:FRI,dayOff3:SAT,prefDayOff1:SUN,prefDayOff2:SAT,prefDayOff3:FRI});
 const r=evaluateReciprocalMatch(a,b); assert.equal(r.category,'great');
});
test('different weeks, unapproved users, and withdrawn offers cannot match',()=>{
 const a=candidate({userId:'a'}), b=candidate({userId:'b',startTime:'09:00',endTime:'18:00',pref1StartTime:'13:00',pref1EndTime:'22:00'});
 assert.equal(evaluateReciprocalMatch(a,{...b,weekStart:'2026-12-28'}),null);
 assert.equal(evaluateReciprocalMatch(a,{...b,accountStatus:'suspended'}),null);
 assert.equal(evaluateReciprocalMatch(a,{...b,offerStatus:'withdrawn'}),null);
 assert.equal(evaluateReciprocalMatch(a,{...a,userId:'a'}),null);
});
test('preference ranking supports the third preferred shift',()=>{
 const a=candidate({userId:'a',pref1StartTime:'06:00',pref1EndTime:'15:00',pref2StartTime:'07:00',pref2EndTime:'16:00',pref3StartTime:'09:00',pref3EndTime:'18:00'});
 const b=candidate({userId:'b',startTime:'09:00',endTime:'18:00',pref1StartTime:'13:00',pref1EndTime:'22:00'});
 const r=evaluateReciprocalMatch(a,b); assert.equal(r.userAMatchedPref,3);
});
