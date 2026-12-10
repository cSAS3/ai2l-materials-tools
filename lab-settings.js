"use strict";
(() => {
  const schema = "ai2l.materials.preferences.v1";
  const units = ["mm", "µm", "cm", "m", "in"];
  const axes = ["X", "Y", "Z"];
  const defaults = {schema, name:"研究室の設定", stl:{unit:"mm", axis:"Z", percent:50}, csv:{x:"焼結温度 [°C]", y:"かさ密度 [g/cm³]", query:1110}};
  let active = null;
  let importId = 0;

  function cleanText(value, maximum, label) {
    if (typeof value !== "string" || value.length > maximum || !value.trim() || /[\u0000-\u001f\u007f]/.test(value)) throw Error(label+"を確認してください。");
    return value.trim();
  }
  function validate(raw) {
    if (!raw || raw.schema !== schema) throw Error("この教材で保存した「研究室設定」のJSONを選んでください。");
    const name = cleanText(raw.name, 60, "設定名");
    const s = raw.stl, c = raw.csv;
    if (!s || !c || !units.includes(s.unit) || !axes.includes(s.axis) || !Number.isInteger(s.percent) || s.percent<0 || s.percent>100) throw Error("STLの単位・軸・断面位置（0～100の整数）を確認してください。");
    const x = cleanText(c.x, 120, "CSVのX列名"), y = cleanText(c.y, 120, "CSVのY列名");
    if (x===y) throw Error("CSVのXとYには異なる列名を指定してください。");
    if (c.query!==null && (typeof c.query!=="number" || !Number.isFinite(c.query))) throw Error("CSVの予測条件は数値または空欄にしてください。");
    return {schema, name, stl:{unit:s.unit,axis:s.axis,percent:s.percent}, csv:{x,y,query:c.query}};
  }
  async function readFile(file) {
    if ((!file) || file.size>16384) throw Error("16 KiB以内の研究室設定JSONを選んでください。");
    let raw;
    try {raw=JSON.parse((await file.text()).replace(/^\uFEFF/,""));} catch {throw Error("JSONの形式を読み取れませんでした。");}
    return validate(raw);
  }
  function href(page, cfg) {return page+"#lab="+encodeURIComponent(JSON.stringify(cfg));}
  function readHash() {
    if(!location.hash.startsWith("#lab="))return null;
    if(location.hash.length>16000)throw Error("設定の長さが上限を超えています。");
    try{return validate(JSON.parse(decodeURIComponent(location.hash.slice(5))));}catch{throw Error("リンクの研究室設定を読み取れません。設定JSONを選び直してください。");}
  }
  const $ = id => document.getElementById(id);
  const setMsg = (s) => {const target=$("lab-status"); if(target)target.textContent=s;};
  function shortDesc(cfg,kind) {
    if(kind==="stl")return cfg.stl.unit+" ／ "+cfg.stl.axis+"軸の"+cfg.stl.percent+"%";
    return cfg.csv.x+" → "+cfg.csv.y+" ／ 予測X＝"+(cfg.csv.query===null?"範囲中央":cfg.csv.query);
  }
  function mount(kind, apply) {
    const file=$("lab-import"), clear=$("lab-reset");
    if (!file || !clear) return;
    function use(config) {
      active=config;
      const details=apply(config);
      setMsg((config?config.name+"　"+shortDesc(config,kind):"標準設定")+ (details?"　"+details:""));
      clear.disabled=!config;
    }
    let initial=null,problem="";
    try{initial=readHash();}catch(e){problem=e.message;}
    if(initial)use(initial);else{clear.disabled=true;setMsg(problem || "標準設定");}
    file.addEventListener("change",async()=>{
      const chosen=file.files[0];if(!chosen)return;
      const token=++importId;
      try{const config=await readFile(chosen);if(token!==importId)return;use(config);}catch(e){if(token===importId)setMsg(e.message+"　現在の設定は保持しています。");}
      finally{if(token===importId)file.value="";}
    });
    clear.addEventListener("click",()=>{
      ++importId;file.value="";use(null);
      if(location.hash.startsWith("#lab=")){try{history.replaceState(null,"",location.href.split("#")[0]);}catch{location.hash="";}}
    });
  }
  function onDataLoaded(apply,kind) {
    if(!active)return;
    const info=apply(active);
    setMsg(active.name+"　"+shortDesc(active,kind)+(info?"　"+info:""));
  }
  function download(config){
    const record = {...config, softwareVersion: "1.2.2"};
    const url=URL.createObjectURL(new Blob([JSON.stringify(record,null,2)+"\n"],{type:"application/json;charset=utf-8"}));
    const link=document.createElement("a");link.href=url;link.download="ai2l-lab-settings.json";
    document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),3000);
  }
  window.MaterialLabSettings={schema,defaults,validate,readFile,href,mount,onDataLoaded,download};
})();
