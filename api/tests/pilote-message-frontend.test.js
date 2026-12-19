'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { format, render, appendTo } = require('../../frontend/src/features/pilote-message');

function element(tag, attributes, ...children) { return { tag, attributes, children }; }
test('formats headings, bullet lists, numbering and multiline prose without changing hashtags', () => {
  const value = '## Résumé\r\n\r\n- Alerte #Trade\r\n- C# et R_75\r\n\r\n3. Attendre\r\n4. Confirmer\r\n\r\n#Hashtag\r\nProchaine clôture';
  assert.deepEqual(format(value),[
    { tag:'h3', text:'Résumé' }, { tag:'ul', start:null, items:['Alerte #Trade','C# et R_75'] },
    { tag:'ol', start:3, items:['Attendre','Confirmer'] }, { tag:'p', text:'#Hashtag\nProchaine clôture' }
  ]);
});
test('renders inline emphasis and code as semantic text nodes, never HTML or links', () => {
  const [p] = render('**Fort** et *simple* `XAUUSD` <img src=x onerror=alert(1)> [ouvrir](javascript:alert(1))',element);
  assert.equal(p.tag,'p');
  assert.deepEqual(p.children.filter(x=>typeof x==='object').map(x=>[x.tag,x.children[0]]),[
    ['strong','Fort'],['em','simple'],['code','XAUUSD']
  ]);
  assert.match(p.children.at(-1),/<img src=x onerror=alert/);
  assert.match(p.children.at(-1),/javascript:alert/);
});
test('preserves indentation, hash syntax and a final unclosed code excerpt', () => {
  const [code] = render('```python\n  # commentaire\n  print("x")',element);
  assert.equal(code.tag,'pre');
  assert.equal(code.attributes.tabIndex,0);
  assert.equal(code.children[0].children[0],'  # commentaire\n  print("x")');
  assert.deepEqual(format('~~~\n## règle\n~~~\n# Fin'),[{tag:'pre',text:'## règle'},{tag:'h2',text:'Fin'}]);
});
test('standalone renderer uses DOM text for a hostile tag and only fixed allowed element names', () => {
  const fake = tag => ({tag,attrs:{},children:[],setAttribute(k,v){this.attrs[k]=v;},append(...nodes){this.children.push(...nodes);}});
  const parent=fake('div');
  parent.ownerDocument={createElement:fake};
  appendTo(parent,'# Résumé\n- <script>alert(1)</script>');
  assert.equal(parent.children[0].tag,'h2');
  assert.equal(parent.children[1].tag,'ul');
  assert.ok(parent.children[1].children[0].children.includes('<script>alert(1)</script>'));
});
