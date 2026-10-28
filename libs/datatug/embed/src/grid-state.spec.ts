import { describe, expect, it } from 'vitest';
import { matchesFields, readGridState, recordKey, relatedRowHref } from './grid-state';
import { compareDecimalValues } from './exact-decimal';
describe('native record links', () => {
  it('roundtrips quoted and composite identifiers without coercing field values', () => {
    const filter = { 'Order ID': 42, "part'key": '0002' };
    const params = new URLSearchParams({ rows: JSON.stringify({filter,record:filter,sort:'Order ID',page:2}) });
    const state = readGridState('?'+params,'rows',Object.keys(filter));
    expect(state.filter).toEqual(filter); expect(state.page).toBe(2);
    expect(matchesFields({'Order ID':42,"part'key":'0002'},filter)).toBe(true);
    expect(matchesFields({'Order ID':'42',"part'key":'0002'},filter)).toBe(false);
    expect(() => readGridState('?rows='+encodeURIComponent('{"filter":{"unknown":1}}'),'rows',Object.keys(filter))).toThrow('unavailable');
    expect(() => readGridState('?rows='+encodeURIComponent('{"page":-1}'),'rows',[])).toThrow('page');
  });
  it('keeps a composite FK together and rejects null or unsafe keys and external links', () => {
    const relation = {href:'/tables/Order%20Details/',bindings:[{local:'order',remote:'OrderID'},{local:'part',remote:'ProductID'}]};
    const href = relatedRowHref({order:4,part:8},'part',[relation],'https://shop.demodb.dev/tables/A/');
    if(!href)throw new Error('Expected a complete composite FK link.');
    const state=new URL(href).searchParams.get('rows');
    if(!state)throw new Error('The FK link has no row filter.');
    expect(JSON.parse(state).filter).toEqual({OrderID:4,ProductID:8});
    expect(relatedRowHref({order:4,part:null},'part',[relation],'https://shop.demodb.dev/')).toBeNull();
    expect(relatedRowHref({order:4,part:8},'part',[{...relation,href:'https://other.test/tables/B/'}],'https://shop.demodb.dev/')).toBeNull();
    expect(recordKey({id:9007199254740992},['id'])).toBeUndefined();
    expect(recordKey({id:0,code:'001'},['id','code'])).toEqual({id:0,code:'001'});
  });
  it('sorts exact text decimals beyond Number precision and across signs', () => {
    expect(compareDecimalValues('9007199254740992.01','9007199254740992.02')).toBeLessThan(0);
    expect(compareDecimalValues('-0.01','0')).toBeLessThan(0);
    expect(compareDecimalValues('1.000','1')).toBe(0);
  });
});
