// Tiny DOM helper shared by the HUD and the screens.
//   h('button', { class: 'act', onclick: fn, 'data-x': 1 }, 'Label', childNode, [more, kids])
// Attributes: class, text, on<event> handlers, style (string), booleans (true -> present).
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}

/** True while a text field has focus: keys belong to the field, not the shortcuts or the easter eggs
 *  (sliders and buttons don't count). Also tells an on-screen keyboard apart from a real resize. */
export function isTyping(el = document.activeElement) {
  if (!el) return false;
  if (el.tagName === 'TEXTAREA' || el.isContentEditable) return true;
  return el.tagName === 'INPUT' && /^(text|search|email|url|tel|password|number)$/.test(el.type);
}
