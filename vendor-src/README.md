# Editör paketi

`renderer/vendor/cm.js` dosyası CodeMirror 6 ile derlenmiş bir paketidir. Uygulama
içerik güvenliği politikası gereği harici CDN kullanamadığı için kütüphane yerel olarak
paketlenmiştir.

Yeniden derlemek için (Node.js gerekir):

```bash
npm install codemirror @codemirror/state @codemirror/view @codemirror/commands @codemirror/search @codemirror/language @codemirror/lang-javascript @codemirror/lang-json @codemirror/lang-html @codemirror/lang-css @codemirror/lang-markdown @codemirror/lang-python @lezer/highlight esbuild
npx esbuild cm-entry.js --bundle --format=iife --outfile=../renderer/vendor/cm.js
```
