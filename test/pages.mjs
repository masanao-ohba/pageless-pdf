// Test pages, each built in a way that usually breaks in print.
const para = (n) => `<p>段落${n}：経路の数を数えるときは、終点からの最短距離を先に求め、距離が小さくなる辺だけをたどる。<code>dist[v]</code> を使う。</p>`;
const many = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1)).join('');

export const pages = {
  // Dark chat screen with an inner scroll area, lazy loading, a sticky input bar, wide code, vh and forced page breaks
  chat: `<!doctype html><html lang="ja"><meta charset="utf-8"><title>🔄 チャット: 経路/復習</title><style>
    html,body{height:100%;margin:0;overflow:hidden;background:#1b1d22;color:#e8eaf0;font:15px/1.7 "Hiragino Sans",sans-serif}
    .app{display:flex;height:100vh}.side{width:240px;background:#101115}.main{flex:1;display:flex;flex-direction:column;min-height:0}
    .scroll{flex:1 1 0;min-height:0;overflow-y:auto}.col{width:680px;margin:0 auto;padding:24px 0}
    .hero{min-height:50vh;background:#27406b;padding:16px}.user{background:#2f3340;border-radius:16px;padding:12px;break-before:page}
    pre{overflow-x:auto;background:#0c0d10;padding:12px;font:13px Menlo,monospace}.bar{position:sticky;bottom:0;background:#333;padding:16px}
    @media print{body{background:#fff!important;color:#ccc!important}.hero{display:none}}
    </style><div class="app"><nav class="side">SIDEBAR_TEXT</nav><div class="main"><header>HEADER_TEXT</header><div class="scroll"><div class="col" id="col">
    <h1>経路の復習</h1><div class="hero">HERO_TEXT</div>${many(260, (n) => (n % 20 ? para(n) : `<div class="user">質問${n}</div>`))}
    <pre><code>const veryLong = [${many(40, (n) => `value${n}, `)}]; // CODE_END</code></pre><div id="more"></div></div>
    <div class="bar"><textarea>INPUT_TEXT</textarea></div></div></div></div>
    <script>new IntersectionObserver((e,o)=>{if(e[0].isIntersecting){o.disconnect();setTimeout(()=>{more.innerHTML='${many(5, para)}<p>LAZY_END</p>'},150)}}).observe(more)</script>`,

  // Ordinary long document with a side menu, an overflowing table, and a min-height in vh
  article: `<!doctype html><html lang="ja"><meta charset="utf-8"><title>仕様書 | ドキュメント</title><style>
    body{margin:0;font:14px/1.7 "Hiragino Sans",sans-serif;color:#1f2430}nav{position:fixed;left:0;top:0;width:200px;height:100vh;background:#eef}
    main{min-height:calc(100vh - 64px);margin-left:240px;width:700px;padding:40px 0}.wrap{overflow-x:auto}td{white-space:nowrap;border:1px solid #999;padding:4px 12px}
    @page{size:A4;margin:20mm}</style><nav>SIDEBAR_TEXT</nav><main><h1>MAIN_TITLE</h1>${many(40, para)}
    <div class="wrap"><table><tr>${many(16, (n) => `<td>列の見出し${n}</td>`)}<td>TABLE_END</td></tr></table></div><p>DOC_END</p></main>`,

  // Menu and content side by side in a CSS grid
  grid: `<!doctype html><html lang="ja"><meta charset="utf-8"><title>段組み</title><style>body{margin:0;font:14px/1.7 sans-serif}
    .g{display:grid;grid-template-columns:200px minmax(0,1fr) 200px}</style><div class="g"><nav>SIDEBAR_TEXT</nav>
    <main><h1>GRID_TITLE</h1>${many(40, para)}</main><aside>TOC_TEXT</aside></div>`,

  // Chinese text, which must keep its own font
  chinese: `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>中文</title><main><h1>CHINESE_TITLE</h1>
    ${many(20, (n) => `<p>第${n}段：计算路径数量时，先求出到终点的最短距离。直接、角度、骨头。<code>dist[v]</code></p>`)}</main>`,

  // List that renders only the visible rows
  virtual: `<!doctype html><html lang="ja"><meta charset="utf-8"><title>一覧</title><style>body{margin:0}#s{height:100vh;overflow-y:auto}
    #in{position:relative;height:${300 * 40}px}.r{position:absolute;height:40px;left:20px}</style><div id="s"><div id="in"></div></div><script>
    const draw=()=>{const a=Math.floor(s.scrollTop/40),b=Math.min(300,a+Math.ceil(s.clientHeight/40)+2);let h='';
    for(let i=a;i<b;i++)h+='<div class="r" style="top:'+i*40+'px">ROW_'+i+'_</div>';document.getElementById('in').innerHTML=h};
    s.onscroll=draw;new ResizeObserver(draw).observe(s);draw()</script>`,
};
