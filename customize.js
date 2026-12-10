"use strict";
(() => {
  const api=window.MaterialLabSettings;
  const $ = id=>document.getElementById(id);
  const names=["name","unit","axis","percent","x","y","query"];
  const input = key=>$("preset-"+key);
  let selected=null, readSequence=0;
  function show(config) {
    const {stl,csv}=config;
    Object.entries({name:config.name,...stl,...csv}).forEach(([k,v])=>{input(k).value=v===null?"":v;});
    update();
  }
  function update(){
    const save=$("preset-save"), source=$("preset-source"), links=[$("open-stl"),$("open-data")];
    try{
      if(names.some(key=>!input(key).checkValidity()))throw Error("入力欄の値と範囲を確認してください。");
      const cfg={schema:api.schema,name:input("name").value,stl:{unit:input("unit").value,axis:input("axis").value,percent:input("percent").valueAsNumber},
        csv:{x:input("x").value,y:input("y").value,query:input("query").value===""?null:input("query").valueAsNumber}};
      selected=api.validate(cfg);save.disabled=false;source.textContent=JSON.stringify({...selected, softwareVersion: "1.2.2"},null,2);$("lab-error").textContent="";
      links.forEach((a,i)=>{a.href=api.href(i===0?"stl.html":"data.html",selected);a.removeAttribute("aria-disabled");});
    }catch(e){
      selected=null;save.disabled=true;source.textContent="";$("lab-error").textContent=e.message;links.forEach(a=>{a.removeAttribute("href");a.setAttribute("aria-disabled","true");});
    }
  }
  names.forEach(k=>input(k).addEventListener("input",()=>{readSequence++;update();}));
  $("preset-default").addEventListener("click",()=>{readSequence++;show(api.defaults);});
  $("preset-save").addEventListener("click",()=>{if(selected)api.download(selected);});
  $("preset-import").addEventListener("change",async e=>{
    const f=e.target.files[0];if(!f)return;const token=++readSequence;
    try{const cfg=await api.readFile(f);if(token===readSequence)show(cfg);}
    catch(err){if(token===readSequence)$("lab-error").textContent=err.message;}
    finally{if(token===readSequence)e.target.value="";}
  });
  show(api.defaults);
})();
