"use strict";

// Present the values supplied by the running tool. Calculations stay in stl.js and data.js/holdout.js.
window.OperationRecord = (() => {
  const panel = document.getElementById("operation-record");
  let language = new URLSearchParams(location.search).get("lang") === "en" ? "en" : "ja";
  let active = null;
  const local = pair => pair[language === "ja" ? 0 : 1];
  function applyLanguage() {
    panel.lang = language;
    panel.querySelectorAll("[data-ja]").forEach(el => {
      el.textContent = language === "ja" ? el.dataset.ja : el.dataset.en;
    });
    document.querySelectorAll("[data-main-ja]").forEach(el => {
      el.textContent = language === "ja" ? el.dataset.mainJa : el.dataset.mainEn;
    });
    panel.querySelector("[data-lang]").textContent = language === "ja" ? "English" : "日本語";
    panel.querySelector("[data-lang]").lang = language === "ja" ? "en" : "ja";
    panel.querySelector("[data-guide]").href = language === "ja" ? "guide/index.html#ja" : "guide/index.html#en";
    draw();
  }
  function draw() {
    const list = panel.querySelector("dl");
    list.replaceChildren();
    if (!active) return;
    for (const [ja,en,value] of active.fields) {
      const dt = document.createElement("dt"), dd = document.createElement("dd");
      dt.textContent = local([ja,en]);
      dd.textContent = Array.isArray(value) ? local(value) : String(value);
      list.append(dt,dd);
    }
  }
  function set(fields, record = null) {
    active = {fields,record};
    panel.querySelector("[data-export]").disabled = !record;
    draw();
  }
  function sources(functions) {
    const host = panel.querySelector("[data-functions]");
    for (const fn of functions) {
      const section = document.createElement("details");
      const label = document.createElement("summary"), code = document.createElement("pre");
      label.textContent = fn.name;
      code.textContent = Function.prototype.toString.call(fn);
      section.append(label,code);
      host.append(section);
    }
  }
  panel.querySelector("[data-lang]").addEventListener("click",() => {
    language = language === "ja" ? "en" : "ja";
    applyLanguage();
  });
  panel.querySelector("[data-export]").addEventListener("click", () => {
    if (!active?.record) return;
    const item = {...active.record, softwareVersion:"1.2.2", savedAt:new Date().toISOString()};
    const file = new Blob([JSON.stringify(item,null,2)],{type:"application/json"});
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = item.tool + "-operation.json";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url),1000);
  });
  applyLanguage();
  return {set,sources};
})();