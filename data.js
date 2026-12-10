"use strict";
(function () {
  const sampleCSV = "焼結温度 [°C],かさ密度 [g/cm³],曲げ強さ [MPa]\n1000,2.63,52\n1020,2.69,65\n1040,2.67,61\n1060,2.74,71\n1080,2.70,68\n1100,2.79,82\n1120,2.77,75\n1140,2.82,90\n1160,2.80,84\n1180,2.86,92\n1200,2.84,88\n1220,2.90,96\n";
  const method = "単回帰、独立・等分散の正規誤差。p(α,β,σ²) ∝ 1/σ²。点ごとの両側95%事後区間。交差検証は1行ずつ除外。";
  const maxBytes = 2 * 1024 * 1024;
  function parseCSV(input) {
    const text = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    if (!text.trim()) throw Error("CSVに列名と測定値を入れてください。");
    const first = text.slice(0, text.indexOf("\n") < 0 ? text.length : text.indexOf("\n"));
    const separators = first.replace(/"(?:[^"]|"")*"/g, "");
    const sep = (separators.match(/\t/g) || []).length > (separators.match(/,/g) || []).length ? "\t" : ",";
    let rows = [], row = [], cell = "", quoted = false, afterQuote = false;
    function endRecord() {
      row.push(cell.trim());
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = []; cell = ""; afterQuote = false;
      if (rows.length > 10001) throw Error("データ行を1万行以内に絞ってください。");
    }
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c !== '"') { cell += c; continue; }
        if (text[i + 1] === '"') { cell += '"'; i++; continue; }
        quoted = false; afterQuote = true; continue;
      }
      if (c === sep) {
        row.push(cell.trim()); cell = ""; afterQuote = false;
        if (row.length >= 200) throw Error("列数は200列までです。必要な列を選んでください。");
      } else if (c === "\n") { endRecord(); }
      else if (c === '"' && cell === "" && !afterQuote) { quoted = true; }
      else if (c === '"' || (afterQuote && !/\s/.test(c))) { throw Error("引用符の閉じ方を確認してください。"); }
      else { cell += c; }
    }
    if (quoted) throw Error("CSVに閉じていない引用符があります。");
    if (cell || row.length || afterQuote) endRecord();
    const heads = rows.shift() || [];
    if (heads.length < 2) throw Error("カンマまたはタブで区切った、2列以上の表を選んでください。");
    if (!rows.length) throw Error("列名の下に測定データがありません。");
    return { heads, rows };
  }
  const numberPattern = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
  function readNumber(s) {
    const t = String(s ?? "").trim();
    return numberPattern.test(t) && Number.isFinite(Number(t)) ? Number(t) : NaN;
  }
  function extract(table, xcol, ycol) {
    const points = []; let badWidths = 0, missing = 0;
    table.rows.forEach((r, i) => {
      if (r.length !== table.heads.length) { badWidths++; return; }
      const x = readNumber(r[xcol]), y = readNumber(r[ycol]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) { missing++; return; }
      points.push({ x, y, record: i + 1 });
    });
    return { points, badWidths, missing };
  }
  // Modified Lentz continued fraction for the regularized incomplete beta function.
  function logGamma(z) {
    const coeff = [676.5203681218851,-1259.1392167224028,771.3234287776531,-176.61502916214059,12.507343278686905,-0.13857109526572012,9.984369578019572e-6,1.5056327351493116e-7];
    const x = z - 1;
    let a = 0.99999999999980993;
    coeff.forEach((c, i) => { a += c / (x + i + 1); });
    const t = x + 7.5;
    return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
  }
  function betaFraction(a, b, x) {
    const floor = 1e-30;
    let c = 1, d = 1 - (a + b) * x / (a + 1);
    if (Math.abs(d) < floor) d = floor;
    d = 1 / d; let h = d;
    for (let m = 1; m <= 500; m++) {
      const mm = 2 * m;
      let k = m * (b - m) * x / ((a + mm - 1) * (a + mm));
      function advance() {
        d = 1 + k * d; if (Math.abs(d) < floor) d = floor;
        c = 1 + k / c; if (Math.abs(c) < floor) c = floor;
        d = 1 / d; return d * c;
      }
      h *= advance();
      k = -(a + m) * (a + b + m) * x / ((a + mm) * (a + mm + 1));
      const delta = advance(); h *= delta;
      if (Math.abs(delta - 1) < 2e-13) return h;
    }
    throw Error("区間推定が収束しませんでした。列の値と単位を確認してください。");
  }
  function regularBeta(a, b, x) {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    const factor = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log1p(-x));
    return x < (a + 1) / (a + b + 2) ? factor * betaFraction(a, b, x) / a : 1 - factor * betaFraction(b, a, 1 - x) / b;
  }
  function t975(df) {
    let lo = 0, hi = 16;
    for (let i = 0; i < 58; i++) {
      const mid = (lo + hi) / 2;
      const tail = 0.5 * regularBeta(df / 2, 0.5, df / (df + mid * mid));
      if (tail > 0.025) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  }
  function fit(points) {
    const n = points.length;
    if (n < 4) throw Error("異なるXを含む、有効な数値の組が4行以上必要です。");
    const xs = points.map(p => p.x), ys = points.map(p => p.y);
    const xmin = Math.min(...xs), xmax = Math.max(...xs), ymin = Math.min(...ys), ymax = Math.max(...ys);
    const scaleX = xmax - xmin, scaleY = ymax - ymin;
    if (scaleX === 0) throw Error("Xの値がすべて同じです。異なる条件を含む列を選んでください。");
    if (scaleY === 0) throw Error("Yが一定で残差分散を推定できません。精度・列・測定値を確認してください。");
    if (!Number.isFinite(scaleX + scaleY)) throw Error("数値の範囲が大きすぎます。単位を変換してください。");
    const xnorm = xs.map(x => (x - xmin) / scaleX), ynorm = ys.map(y => (y - ymin) / scaleY);
    const mx = xnorm.reduce((s, x) => s + x, 0) / n, my = ynorm.reduce((s, y) => s + y, 0) / n;
    let xx = 0, xy = 0;
    xnorm.forEach((v, i) => { const dx = v - mx; xx += dx * dx; xy += dx * (ynorm[i] - my); });
    const b = xy / xx;
    const residuals = ynorm.map((v, i) => v - (my + b * (xnorm[i] - mx)));
    const sse = residuals.reduce((s, r) => s + r * r, 0);
    if (sse <= n * (64 * Number.EPSILON) ** 2) throw Error("測定値が数値精度内で直線に一致し、採用した事前分布では区間を定められません。反復測定や丸め前の値を確認してください。");
    const df = n - 2, sigma = Math.sqrt(sse / df), t = t975(df);
    let mae = 0, baseline = 0, undefinedLOO = false;
    residuals.forEach((r, i) => {
      const leverage = 1 / n + (xnorm[i] - mx) ** 2 / xx;
      if (1 - leverage <= 1e-12) undefinedLOO = true;
      else mae += Math.abs(r / (1 - leverage)) / n;
      baseline += Math.abs((ynorm[i] - my) * n / (n - 1)) / n;
    });
    const slope = (b * scaleY) / scaleX, slopeHalf = (t * sigma * scaleY) / (Math.sqrt(xx) * scaleX);
    if (![slope, slopeHalf, slope - slopeHalf, slope + slopeHalf].every(Number.isFinite)) throw Error("係数の表現範囲を超えました。列の単位を変換してください。");
    return { n, xmin, xmax, ymin, ymax, scaleX, scaleY, mx, my, b, xx, sigma, df, t, slope, slopeInterval: [slope - slopeHalf, slope + slopeHalf],
      mae: undefinedLOO ? null : mae * scaleY, baseline: baseline * scaleY };
  }
  function predict(m, x) {
    const dx = (x - m.xmin) / m.scaleX - m.mx;
    const h = 1 / m.n + (dx / Math.sqrt(m.xx)) ** 2;
    const center = m.ymin + (m.my + m.b * dx) * m.scaleY;
    const half = q => m.t * m.sigma * m.scaleY * Math.sqrt(q);
    const ci = half(h), pi = half(1 + h);
    if (![center,center-ci,center+ci,center-pi,center+pi].every(Number.isFinite)) throw Error("予測値が表示できる範囲を超えています。Xを測定範囲に近づけてください。");
    return { x, center, mean95: [center-ci,center+ci], observation95: [center-pi,center+pi], extrapolated: x < m.xmin || x > m.xmax };
  }
  const regression = { parseCSV, extract, fit, predict, t975, readNumber, sampleCSV };
  if (typeof module !== "undefined" && module.exports) module.exports = regression;
  if (typeof document === "undefined") return;
  window.AI2LRegression = regression;
  if (!document.getElementById("plot")) return;
  const $ = id => document.getElementById(id);
  const state = { name: "", table: null, extracted: null, model: null, prediction: null, stamp: 0 };
  const fmt = x => Number.isFinite(x) ? (Math.abs(x) >= 1e7 || (x !== 0 && Math.abs(x) < .001) ? x.toExponential(3) : new Intl.NumberFormat("ja-JP",{maximumSignificantDigits:5,useGrouping:false}).format(x)) : "—";
  const interval = a => fmt(a[0]) + " ～ " + fmt(a[1]);
  function label(col) {
    const s = state.table.heads[col]; return s || ("列" + (col + 1));
  }
  function unit(s) { return s.match(/[\[［(（]([^\]］)）]+)[\]］)）]\s*$/)?.[1] || ""; }
  function svg(tag, attrs, content) {
    const node = document.createElementNS("http://www.w3.org/2000/svg",tag);
    Object.entries(attrs).forEach(([k,v]) => node.setAttribute(k,String(v)));
    if (content !== undefined) node.textContent = content;
    return node;
  }
  function plot(m, query, xLabel, yLabel) {
    const paper = $("plot"); paper.replaceChildren();
    const chart = {left:85,right:690,top:46,bottom:338};
    const graphQuery = query && query.x >= m.xmin-.3*m.scaleX && query.x <= m.xmax+.3*m.scaleX;
    const xlo = Math.min(m.xmin,graphQuery ? query.x : m.xmin), xhi=Math.max(m.xmax,graphQuery ? query.x : m.xmax);
    const knots = Array.from({length:81},(_,i) => predict(m, xlo+(xhi-xlo)*i/80));
    const lowest=Math.min(m.ymin,...knots.map(p=>p.observation95[0])), highest=Math.max(m.ymax,...knots.map(p=>p.observation95[1]));
    const spread=highest-lowest, ylo=lowest-spread*.06, yhi=highest+spread*.06;
    if (![spread,ylo,yhi,yhi-ylo].every(Number.isFinite) || yhi===ylo) throw Error("図の範囲が数値精度を超えました。列の単位または原点を変換してください。");
    const X=v=>chart.left+(v-xlo)/(xhi-xlo)*(chart.right-chart.left), Y=v=>chart.bottom-(v-ylo)/(yhi-ylo)*(chart.bottom-chart.top);
    const add=(t,a,c)=>paper.append(svg(t,a,c));
    const txt=(x,y,t,anchor="middle")=>add("text",{x,y,"text-anchor":anchor,fill:"#355747","font-size":14},t);
    for (let i=0;i<=4;i++) {
      const v=ylo+(yhi-ylo)*i/4; add("line",{x1:chart.left,x2:chart.right,y1:Y(v),y2:Y(v),stroke:"#d4ded7"});txt(chart.left-9,Y(v)+5,fmt(v),"end");
      const xv=xlo+(xhi-xlo)*i/4; txt(X(xv),chart.bottom+22,fmt(xv));
    }
    function band(key,color){
      const list=knots.map(p=>[X(p.x),Y(p[key][0])]).concat(knots.slice().reverse().map(p=>[X(p.x),Y(p[key][1])]));
      add("polygon",{points:list.map(a=>a.join(",")).join(" "),fill:color});
    }
    band("observation95","#e2ece8");band("mean95","#9bcab5");
    add("polyline",{points:knots.map(p=>X(p.x)+","+Y(p.center)).join(" "),fill:"none",stroke:"#14634f","stroke-width":2.7});
    if (graphQuery) {add("line",{x1:X(query.x),x2:X(query.x),y1:chart.top,y2:chart.bottom,stroke:"#a8502b","stroke-dasharray":"6 5","stroke-width":2});}
    state.extracted.points.forEach(p=>add("circle",{cx:X(p.x),cy:Y(p.y),r:m.n>400?1.9:4,fill:"#24483c",opacity:m.n>400?.45:.85}));
    add("path",{d:"M"+chart.left+" "+chart.top+"V"+chart.bottom+"H"+chart.right,stroke:"#526c5c",fill:"none"});
    const shorten=s=>Array.from(s).length>37?Array.from(s).slice(0,35).join("")+"…":s;
    txt(chart.left,26,shorten(yLabel),"start");txt((chart.left+chart.right)/2,390,shorten(xLabel));
    $("caption").textContent = "横軸　"+xLabel+"　／　縦軸　"+yLabel+(query&&!graphQuery?"　選択したXは図外です。下の数値で確認できます。":"");
  }
  function hideFit(message) {
    $("fit").hidden = true; $("empty").hidden = false; $("empty").textContent = message;
    state.model = null; state.prediction = null; $("save").disabled = true;
  }
  function refit(resetQuery) {
    $("problems").textContent = ""; $("rows").textContent=""; $("domain").textContent="";
    try {
      if (!state.table) {hideFit("CSVを選ぶか、架空データを試してください。");return;}
      const xi=Number($("xcol").value), yi=Number($("ycol").value);
      if (xi===yi) throw Error("XとYには別の列を選んでください。");
      state.extracted=extract(state.table,xi,yi);
      const e=state.extracted, repeated=e.points.length-new Set(e.points.map(p=>p.x)).size;
      $("rows").textContent="全"+state.table.rows.length+"行中 "+e.points.length+"行を使用。欠測・非数値 "+e.missing+"行、列数不一致 "+e.badWidths+"行を除外。";
      const model=fit(e.points); state.model=model;
      $("looNote").textContent=model.mae===null?"ある行を外すと残りのXがすべて同じになり、直線の交差検証誤差を定義できません。":"直線と平均は同じ "+model.n+" 行で比較しました。"+(repeated?"同じXの追加行が"+repeated+"行あります。同一試料の反復ならロット単位の検証も必要です。":"");
      const xu=unit(label(xi)),yu=unit(label(yi)), yUnit=yu?" "+yu:"";
      $("slope").textContent=fmt(model.slope)+(xu&&yu?" "+yu+" / "+xu:"");
      $("slopeInterval").textContent="傾きの95%信用区間　"+interval(model.slopeInterval)+(xu&&yu?" "+yu+" / "+xu:"");
      $("loo").textContent=fmt(model.mae)+(model.mae===null?"":yUnit); $("baseline").textContent=fmt(model.baseline)+yUnit;
      $("domain").textContent="測定したXの範囲　"+fmt(model.xmin)+" ～ "+fmt(model.xmax)+(xu?" "+xu:"");
      $("query").setAttribute("aria-label","予測したい "+label(xi));
      if(resetQuery || $("query").value==="") $("query").value=String(Number((model.xmin+model.scaleX/2).toPrecision(12)));
      $("empty").hidden=true; $("fit").hidden=false; updateQuery();
    } catch(e) {hideFit(e.message);$("problems").textContent=e.message;}
  }
  function updateQuery() {
    const m=state.model;if(!m)return;
    const xi=Number($("xcol").value),yi=Number($("ycol").value),yu=unit(label(yi)),suffix=yu?" "+yu:"";
    try {
      const x=readNumber($("query").value);if(!Number.isFinite(x)) throw Error("予測したいXに有限の数値を入れてください。");
      const p=predict(m,x);
      plot(m,p,label(xi),label(yi));state.prediction=p;
      $("point").textContent=fmt(p.center)+suffix;$("mean").textContent=interval(p.mean95)+suffix;$("newobs").textContent=interval(p.observation95)+suffix;
      $("zone").textContent=p.extrapolated?"測定範囲外（外挿）":"測定範囲内";$("zone").classList.toggle("warn",p.extrapolated);
      $("queryNotice").textContent=p.extrapolated?"測定範囲の外です。この区間は直線が範囲外でも続くという仮定のもとでの値です。":"";
      $("modelNotice").textContent="帯は、誤差の幅が一定の直線モデルを置いたときの区間です。";$("save").disabled=false;
    } catch(e) {
      state.prediction=null;$("save").disabled=true;$("queryNotice").textContent=e.message;
      ["point","mean","newobs","zone"].forEach(k=>$(k).textContent="—");
      try {plot(m,null,label(xi),label(yi));} catch { $("plot").replaceChildren(); }
    }
  }
  function openText(text,name) {
    const table=parseCSV(text);state.name=name;state.table=table;
    $("guess").value="";$("reflection").value="";$("source").textContent=name;
    const candidates=table.heads.map((h,i)=>({i,count:table.rows.reduce((n,r)=>n+(Number.isFinite(readNumber(r[i]))?1:0),0)})).filter(c=>c.count>0);
    for (const k of ["xcol","ycol"]) {
      $(k).replaceChildren(...table.heads.map((v,i)=>{const op=document.createElement("option");op.value=i;op.textContent=(v||"名称なし")+"（"+(i+1)+"列目）";return op;}));
    }
    $("xcol").value=candidates[0]?.i ?? 0;
    $("ycol").value=candidates[1]?.i ?? (Number($("xcol").value)===0?1:0);
    refit(true);
    window.MaterialLabSettings?.onDataLoaded(applyLabPreset,"csv");
  }
  function applyLabPreset(config) {
    if (!state.table) return "CSVを開くと適用します。";
    if (!config) {
      const cols=state.table.heads.map((_,i)=>i).filter(i=>state.table.rows.some(row=>Number.isFinite(readNumber(row[i]))));
      $("xcol").value=cols[0] ?? 0; $("ycol").value=cols[1] ?? (Number($("xcol").value)===0?1:0);
      refit(true); return "";
    }
    const indices=name=>state.table.heads.map((s,i)=>s===name?i:-1).filter(i=>i>=0);
    const a=indices(config.csv.x), b=indices(config.csv.y);
    if(a.length!==1 || b.length!==1) return "この表には列名が一意に一致しないため、列と予測値は未適用です。";
    $("xcol").value=a[0]; $("ycol").value=b[0]; refit(true);
    if(!state.model) return "列は適用済み。データの状態を画面で確認してください。";
    if(config.csv.query!==null){$("query").value=config.csv.query;updateQuery();}
    return "指定した列と条件を適用しました。";
  }
  function download(filename,blob) {
    const a=document.createElement("a"),url=URL.createObjectURL(blob);a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),3000);
  }
  $("file").addEventListener("change",async e=>{
    const f=e.target.files[0];if(!f)return;const stamp=++state.stamp;
    try {
      if (f.size>maxBytes) throw Error("2 MiB以下のCSVを選んでください。");
      const bytes=await f.arrayBuffer();if(stamp!==state.stamp)return;
      let text;try{text=new TextDecoder("utf-8",{fatal:true}).decode(bytes);}catch{text=new TextDecoder("shift_jis",{fatal:true}).decode(bytes);}
      openText(text,f.name);
    } catch(error) {
      if(stamp!==state.stamp)return;
      state.table=null;state.extracted=null;state.name="";$("xcol").replaceChildren();$("ycol").replaceChildren();$("query").value="";$("source").textContent="読み込み停止　"+f.name;
      $("rows").textContent="";$("domain").textContent="";$("problems").textContent=error.message;hideFit("測定データを読み込めませんでした。");
    } finally {if(stamp===state.stamp)$("file").value="";}
  });
  $("xcol").addEventListener("change",()=>refit(true));$("ycol").addEventListener("change",()=>refit(false));$("query").addEventListener("change",updateQuery);$("query").addEventListener("input",updateQuery);
  $("sample").addEventListener("click",()=>{state.stamp++;$("file").value="";openText(sampleCSV,"架空の焼結実験（12行）");});
  $("downloadSample").addEventListener("click",()=>download("ai2l_架空焼結測定.csv",new Blob(["\uFEFF",sampleCSV],{type:"text/csv;charset=utf-8"})));
  $("save").addEventListener("click",()=>{
    if(!state.model||!state.prediction)return;
    const m=state.model,e=state.extracted,xi=Number($("xcol").value),yi=Number($("ycol").value);
    const data={schema:"ai2l.materials.simple-linear.v1",softwareVersion:"1.2.2",savedAt:new Date().toISOString(),source:state.name,columns:{x:label(xi),y:label(yi),xColumn:xi+1,yColumn:yi+1},dataRecords:state.table.rows.length,excluded:{nonNumericOrMissing:e.missing,columnCountMismatch:e.badWidths},used:e.points,method,units:{x:unit(label(xi)),y:unit(label(yi))},df:m.df,t975:m.t,trainingRange:[m.xmin,m.xmax],slope:m.slope,slope95:m.slopeInterval,baselineMAE:m.baseline,leaveOneOutMAE:m.mae,prediction:state.prediction,priorPrediction:$("guess").value,nextMeasurement:$("reflection").value};
    download("AI2L_測定予測記録.json",new Blob([JSON.stringify(data,null,2)],{type:"application/json;charset=utf-8"}));
  });
  openText(sampleCSV,"架空の焼結実験（12行）");
  window.MaterialLabSettings?.mount("csv",applyLabPreset);
})();

