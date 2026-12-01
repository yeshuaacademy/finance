import { describe, expect, it } from 'vitest';
import { planRetrospectiveCategoryReview, type CurrentHistoricalBooking, type ConfirmedCorrection } from '../../server/services/retrospectiveCategoryReview';

const from = {projectId:'ya',typeId:'expense',categoryId:'old'};
const to = {projectId:'ya',typeId:'expense',categoryId:'new'};
const row = (id:string, extra:Partial<CurrentHistoricalBooking>={}):CurrentHistoricalBooking => ({
  workspaceId:'a', transactionId:id, bookingId:'b-'+id, bookingEvidenceHash:'hash-'+id, dimensions:from,
  accountId:'x', counterpartyIban:'NL89INGB1234567890', direction:'debit',amountMinor:725n,
  description:'Supplier   subscription', paymentPurpose:'Workspace tools', date:'2026-03-01',locked:false,...extra,
});
const source = row('source',{dimensions:to,date:'2026-11-01'});
const correction: ConfirmedCorrection = {
  workspaceId:'a',sourceTransactionId:'source',currentBookingId:source.bookingId,decisionId:'approved-change',
  evidenceHash:'hash-change',action:'CHANGE_BOOKING',confirmedBy:'owner',before:from,after:to,
};
const plan = (rows:CurrentHistoricalBooking[], decisions=[correction]) =>
  planRetrospectiveCategoryReview({workspaceId:'a',currentBookings:[source,...rows],confirmedCorrections:decisions});

describe('retrospective category review planning',()=>{
  it('proposes exact prior matches, separates locked rows, and preserves cash movement',()=>{
    const result=plan([row('a'),row('b',{locked:true})]);
    expect(result.candidates.map(c=>[c.transactionId,c.disposition,c.proposed.categoryId]))
      .toEqual([['a','REVIEW','new'],['b','LOCKED_REOPEN_REQUIRED','new']]);
    expect(result).toMatchObject({affectedDebitMinor:'1450',affectedCreditMinor:'0',bankMovementDeltaMinor:'0',writesPerformed:false});
  });
  it('excludes different purposes, accounts, amount, direction, later dates and workspaces',()=>{
    expect(plan([
      row('a',{paymentPurpose:'Other'}),row('b',{accountId:'y'}),row('c',{amountMinor:724n}),
      row('d',{direction:'credit'}),row('e',{date:'2026-12-01'}),row('f',{workspaceId:'other'}),
      row('g',{counterpartyIban:null}),row('h',{paymentPurpose:null}),
    ]).candidates).toEqual([]);
  });
  it('holds a group when another exact match has a conflicting booking',()=>{
    expect(plan([row('a'),row('b',{dimensions:{...from,categoryId:'third'}})]))
      .toMatchObject({candidates:[],conflictingGroups:1});
  });
  it('requires the current reviewed change rather than a stale, unconfirmed or wrong action',()=>{
    for(const invalid of [{...correction,currentBookingId:'stale'},{...correction,confirmedBy:''},
                          {...correction,action:'ASSIGN_MANUALLY'} as ConfirmedCorrection]){
      expect(plan([row('a')],[invalid]).candidates).toEqual([]);
    }
  });
  it('pins the exact evidence and fails closed on duplicate current bookings',()=>{
    const a=plan([row('a'),row('b')]);
    expect(a.planHash).toBe(plan([row('b'),row('a')]).planHash);
    expect(a.planHash).not.toBe(plan([row('a',{bookingEvidenceHash:'updated'}),row('b')]).planHash);
    expect(()=>plan([row('a'),row('a')])).toThrow('Duplicate');
  });
});
