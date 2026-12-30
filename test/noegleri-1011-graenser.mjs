/** N8a observation only: deliberately NOT an acceptance test for partial keys.
 * These limits remain deferred by dele/10.11.md. All values are synthetic.
 */
import assert from 'node:assert/strict';
import { lavFelt, lavHarness } from './hjaelp/hemmelig-sele.mjs';
function el(text, x = 0, tag = 'SPAN', children = []) {
  const n = lavFelt({tag, label:''});
  Object.assign(n, {nodeType:1, display:tag === 'DIV' ? 'block' : 'inline', innerText:text, textContent:text,
    getBoundingClientRect:() => ({x,y:100,left:x,top:100,right:x+100,bottom:120,width:100,height:20}),
    childNodes:children.length ? children : [{nodeType:3,nodeValue:text,textContent:text,childNodes:[]}]});
  n.childNodes.forEach((c,i) => Object.assign(c,{parentNode:n,previousSibling:n.childNodes[i-1] || null,nextSibling:n.childNodes[i+1] || null}));
  return n;
}
function row(children) { return el(children.map(c=>c.textContent).join(''), 0, 'DIV', children); }
async function read(selected) {
  const h = lavHarness({felter:{'#key':selected}});
  const answer = h.send('secret_to_keychain',{selector:'#key',service:'test',account:'main',exists:'none'});
  const first = await Promise.race([answer.then(result=>({result})),h.kort().then(card=>({card}))]);
  if (first.card) await h.popup({op:'gem',id:first.card.id});
  const result = await answer;
  return {ok:result.ok,error:result.error,value:result.__forsegl?.vaerdi};
}
const prefix = 'sk_live_', tail = 'synthetictail';
const plain = row([el(prefix,0),el(tail,100)]);
const a = await read(plain.childNodes[0]);
assert.equal(a.ok,true);
assert.equal(a.value,prefix,'known all-lowercase tail limit changed; re-evaluate the deferred finding');
console.log('N8a CONFIRMED: a lowercase tail without digits is omitted; only the selected prefix is returned. No keychain is called.');
const nested = row([el(prefix,0,'SPAN',[el(prefix,0)]),el('51Synthetic77',100,'SPAN',[el('51Synthetic77',100)])]);
const b = await read(nested.childNodes[0].childNodes[0]);
assert.equal(b.ok,true);
assert.equal(b.value,prefix,'known nested-pieces limit changed; re-evaluate the deferred finding');
console.log('N8a CONFIRMED: pieces nested in separate wrappers are not joined. Deferred, no product change.');
console.log('These observations are NOT green evidence that partial-key saving is correct.');
