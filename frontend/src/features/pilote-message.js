'use strict';
(function(root) {
  // Formatting only: never interpret HTML, URLs, attributes or event handlers.
  const fence = /^ {0,3}(`{3,}|~{3,})(?:[ \t]*[\w+.-]+)?[ \t]*$/;
  const title = /^ {0,3}(#{1,6})[ \t]+(\S.*)$/;
  const list = /^ {0,3}([-*+]|\d{1,9}\.)[ \t]+(\S.*)$/;
  const ordered = marker => marker.endsWith('.');
  const blockStart = line => fence.test(line) || title.test(line) || list.test(line);
  function format(value) {
    const lines = String(value ?? '').replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    for (let i = 0; i < lines.length;) {
      const line = lines[i++];
      if (!line.trim()) continue;
      const open = line.match(fence);
      if (open) {
        const code = [];
        const terminator = new RegExp('^ {0,3}' + open[1][0] + '{' + open[1].length + ',}[ \\t]*$');
        while (i < lines.length && !terminator.test(lines[i])) code.push(lines[i++]);
        if (i < lines.length) i++;
        out.push({ tag:'pre', text:code.join('\n') });
        continue;
      }
      const heading = line.match(title);
      if (heading) {
        out.push({ tag:'h' + Math.min(6, heading[1].length + 1), text:heading[2].replace(/[ \t]+#+[ \t]*$/, '') });
        continue;
      }
      const firstItem = line.match(list);
      if (firstItem) {
        const numbered = ordered(firstItem[1]);
        const items = [firstItem[2]];
        while (i < lines.length) {
          const item = lines[i].match(list);
          if (!item || ordered(item[1]) !== numbered) break;
          items.push(item[2]);
          i++;
        }
        out.push({ tag:numbered ? 'ol' : 'ul', start:numbered ? parseInt(firstItem[1], 10) : null, items });
        continue;
      }
      const paragraph = [line];
      while (i < lines.length && lines[i].trim() && !blockStart(lines[i])) paragraph.push(lines[i++]);
      out.push({ tag:'p', text:paragraph.join('\n') });
    }
    return out;
  }
  function inline(text, element) {
    // Pair common delimiters without modifying unmatched punctuation or #Tags.
    const matches = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|(^|[\s(])\*([^*\n]+)\*(?=[\s.,:;!?)]|$)/g;
    const result = [];
    let end = 0;
    for (const m of text.matchAll(matches)) {
      result.push(text.slice(end, m.index) + (m[3] || ''));
      result.push(element(m[1] ? 'code' : m[2] ? 'strong' : 'em', { key:m.index }, m[1] || m[2] || m[4]));
      end = m.index + m[0].length;
    }
    result.push(text.slice(end));
    return result;
  }
  function render(value, element) {
    return format(value).map((b, key) => {
      if (b.tag === 'pre') return element('pre', { key, tabIndex:0, 'aria-label':'Bloc de code' }, element('code', null, b.text));
      if (b.items) return element(b.tag, b.tag === 'ol' ? { key, start:b.start } : { key }, ...b.items.map((item,i) => element('li', { key:i }, ...inline(item,element))));
      return element(b.tag, { key }, ...inline(b.text,element));
    });
  }
  function appendTo(container, value) {
    const doc = container.ownerDocument;
    const element = (tag, attrs, ...children) => {
      const node = doc.createElement(tag);
      for (const [name,v] of Object.entries(attrs || {})) if (name !== 'key') node.setAttribute(name,v);
      node.append(...children);
      return node;
    };
    container.append(...render(value,element));
  }
  const api = { format, render, appendTo };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PiloteMessage = api;
})(typeof globalThis === 'undefined' ? this : globalThis);
