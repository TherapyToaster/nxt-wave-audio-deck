'use strict';
// Same rule as content.js: Alt/Option + physical 1-8 plays pads, Alt+Escape mutes; never inside text fields.
function padShortcut(event) {
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat || event.isComposing) return null;
  if (event.composedPath().some(node => node?.matches?.('input,select,textarea,[role="textbox"],[role="combobox"],[contenteditable]:not([contenteditable="false"])'))) return null;
  if (event.code === 'Escape') return 'mute';
  const match = /^(?:Digit|Numpad)([1-8])$/.exec(event.code);
  return match ? Number(match[1]) - 1 : null;
}
globalThis.padShortcut = padShortcut;
